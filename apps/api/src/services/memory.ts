import {
  db,
  memories,
  memoryFeedback,
  memoryRelations,
  memorySources,
  apiKeys,
} from "../db/index.js";
import type { MemorySourceRow } from "../db/index.js";
import {
  generateEmbedding,
  expandMemory,
  extractAtomicMemories,
  extractTranscriptMemories,
  generateQueryVariants,
} from "./embedding.js";
import { TRANSCRIPT_MAX_MEMORIES, type TranscriptMemory } from "../lib/transcript-extraction.js";
import { GATE_QUESTIONS, GATE_SKIP_MESSAGE, verdictFrom, type GateVerdict } from "../lib/memory-gate.js";
import { precheckMemory, queryNeedsRewrite, rerankDocuments, rerankMemories } from "../lib/openrouter.js";
import {
  classifyWithSimilarMemories,
  type SimilarMemoryForClassification,
} from "./relation.js";
import {
  incrementMemoryCount,
  decrementMemoryCount,
  checkMemoryLimit,
  getOrCreateDefaultWorkspace,
} from "./subscription.js";
import { invalidateApiKey, invalidateCachedProfile } from "./cache.js";
import { normalizeProjectName, normalizeScope } from "../utils/index.js";
import { logger } from "../lib/logger.js";
import { redactSecrets, isOnlySecret } from "../lib/redact.js";
import { isValidDay } from "../lib/memory-context.js";
import {
  eq,
  and,
  isNull,
  lt,
  asc,
  desc,
  sql,
  ne,
  like,
  ilike,
  inArray,
  notInArray,
  or,
} from "drizzle-orm";
import { cosineDistance } from "drizzle-orm";
import type {
  FeedbackType,
  Memory,
  MemoryCategory,
  MemoryFeedbackResponse,
  MemoryGraphLink,
  MemoryGraphLinkType,
  MemoryGraphNode,
  MemoryGraphResponse,
  MemoryHistoryResponse,
  MemoryProfile,
  MemorySource,
  MemoryVersionSummary,
  SaveMemoryResponse,
  MemoryWithRelevance,
  SearchMemoryResponse,
} from "@memcontext/types";
import type { TimingContext } from "../utils/timing.js";
import { startAdaptivePoll } from "../utils/adaptive-poll.js";
import { withTiming } from "../utils/timing.js";

const SIMILARITY_THRESHOLD = 0.3;
const SEARCH_THRESHOLD = 0.6;
// Reranking: how many fused candidates the decision model scores, and the absolute score (0-1) a result needs.
// Chosen on 23 real prompts judged by 3 models: 0.4 keeps nearly all useful search results and drops ~60% of
// the junk.
const RERANK_CANDIDATES = 24;
const RERANK_BRANCH_DEPTH = 24;
const MAX_RERANK_CANDIDATES = 24;
export const MIN_RERANK_RELEVANCE = 0.5;
const RERANK_SEARCH_THRESHOLD = 0.8;
const SIMILAR_MEMORIES_LIMIT = 5;
const NO_PROJECT_FILTER_VALUE = "__memcontext_no_project__";
const LONG_CONTENT_THRESHOLD = 800;
const GATED_LONG_CONTENT_THRESHOLD = 350;
const ESTIMATED_CHARS_PER_MEMORY = 200;
const MAX_RESERVED_MEMORY_SLOTS = 25;
const MAX_TRANSCRIPT_CHUNK_SLOTS = TRANSCRIPT_MAX_MEMORIES;
const MEMORY_SOURCE_POLL_INTERVAL_MS = 1500;
const MAX_IDLE_POLL_INTERVAL_MS = 30_000;
const MEMORY_SOURCE_STALE_AFTER_MS = 60 * 60 * 1000;

let memorySourceProcessorStarted = false;
let memorySourceProcessorRunning = false;

interface SaveMemoryParams {
  userId: string;
  workspaceId?: string;
  vaultId?: string;
  content: string;
  category?: MemoryCategory;
  scope?: string;
  project?: string;
  source: MemorySource;
  client?: string;
  memoryType?: "member" | "user" | "document" | "company";
  timing?: TimingContext;
  validUntil?: string;
  /** Day (YYYY-MM-DD) the fact was said, for imported/ingested transcripts. */
  sourceDate?: string;
  /** Synced chat session the fact was learned from. */
  ingestSessionId?: string;
  /** Written by an AI agent on its own (MCP save_memory): only durable knowledge is kept. */
  agentWritten?: boolean;
  /** "auto" (default): an unclear note is rewritten before embedding; "off": always stored and embedded as written. */
  rewrite?: "auto" | "off";
}

type SaveMemoryResult =
  | SaveMemoryResponse
  | {
      id: "";
      status: "limit_exceeded";
      current?: number;
      limit?: number;
    }
  | {
      id: "";
      status: "skipped";
      message: string;
      redacted: number;
    };

interface MemorySourcePayload {
  content: string;
  validUntil?: string | null;
  memoryType?: "member" | "user" | "document" | "company";
  /** transcript: synced chat; agent_note: a long note an AI agent saved. Both use the strict extractor. */
  mode?: "transcript" | "agent_note";
  client?: string;
  sessionId?: string;
  date?: string;
  sourceDate?: string;
  /** The caller's rewrite choice, applied to every fact split out of the note. */
  rewrite?: "auto" | "off";
}

interface AtomicSaveOptions {
  scope?: string;
  project?: string;
  workspaceId?: string;
  vaultId?: string;
  memoryType?: "member" | "user" | "document" | "company";
  skipLimitCheck?: boolean;
  countTowardsUserLimit?: boolean;
  /** Agent-written memory: the quality gate runs in the same decision request as the rewrite check. */
  gated?: boolean;
}

interface SearchMemoriesParams {
  userId: string;
  workspaceId?: string;
  visibleUserId?: string;
  vaultId?: string;
  memoryTypes?: Array<"member" | "user" | "document" | "company">;
  query: string;
  limit?: number;
  category?: MemoryCategory;
  scope?: string;
  scopes?: string[];
  project?: string;
  timing?: TimingContext;
  threshold?: number;
  /**
   * Rerank the top candidates with the decision model: results below `minRelevance` are dropped and
   * `relevance` becomes the reranker's absolute score (0-1) instead of a share of the top hit.
   */
  rerank?: boolean;
  minRelevance?: number;
  /** "applicability" (default): memory-aware rubric with metadata; "direct": the generic document reranker. */
  rerankModel?: "applicability" | "direct";
  /** Project the request comes from: a hint for the reranker, never a filter. */
  projectHint?: string;
  /** When the reranker fails: keep the fused order (explicit search) or return nothing (automatic recall). */
  onRerankFailure?: "fused" | "empty";
  /** Force LLM query variants on or off (automatic recall turns them off). Otherwise `rewrite` decides. */
  expandVariants?: boolean;
  /**
   * "auto": the query is rewritten into variants only when it needs it - a fast decision model judges it vague
   * (checked in parallel with the first retrieval), or it finds fewer than 3 matches. "off": never rewritten.
   * Default: "off" for reranked searches (measured: rewrites added no answers, cost precision and ~3 s), while
   * non-reranked searches keep the sparse-results fallback.
   */
  rewrite?: "auto" | "off";
  /** Memories to leave out (e.g. already shown in this session), so ranking spends its slots on new ones. */
  excludeIds?: string[];
  /** Leave in-progress notes out of the ranking (callers that load the handoff separately). */
  excludeHandoffs?: boolean;
  /** With `project`: also match user-wide memories (no project), e.g. preferences that apply everywhere. */
  includeUnprojected?: boolean;
}

export async function saveMemory(
  params: SaveMemoryParams,
): Promise<SaveMemoryResult> {
  const { userId } = params;
  const { text: content, count: redacted } = redactSecrets(params.content);
  if (redacted > 0 && isOnlySecret(content)) {
    logger.info({ userId, redacted }, "memory skipped (secret only)");
    return {
      id: "",
      status: "skipped",
      message: "Not saved: the content was only a secret (passwords, keys and card numbers are never stored).",
      redacted,
    };
  }
  const result = await saveRedactedMemory({ ...params, content });
  // Reported even when the note is then skipped (e.g. by the quality gate): the caller should know a secret was seen.
  return redacted > 0 && result.status !== "limit_exceeded" ? { ...result, redacted } : result;
}

async function saveRedactedMemory(
  params: SaveMemoryParams,
): Promise<SaveMemoryResult> {
  const { userId, content, category, source, timing, validUntil } = params;
  const scope = normalizeScope(params.scope);
  const noProject = params.project === NO_PROJECT_FILTER_VALUE;
  const project = noProject ? undefined : normalizeProjectName(params.project);
  const workspaceId =
    params.workspaceId ?? (await getOrCreateDefaultWorkspace(params.userId));
  const vaultId = params.vaultId;
  const memoryType =
    params.memoryType === "user" ? "member" : (params.memoryType ?? "member");

  // Agent-written personal memories pass a quality gate (dashboard, SDK and Context Vault writes don't).
  const gated = Boolean(params.agentWritten) && memoryType === "member" && !vaultId;

  // Agent notes are split into atomic facts by the strict extractor much earlier than other long content: notes
  // of a few hundred characters usually mix one durable fact with narration that would otherwise be stored whole.
  if (content.length > (gated ? GATED_LONG_CONTENT_THRESHOLD : LONG_CONTENT_THRESHOLD)) {
    return enqueueLongMemorySource({
      userId,
      workspaceId,
      vaultId,
      content,
      category,
      source,
      client: params.client,
      scope,
      project,
      memoryType,
      validUntil,
      agentNote: gated,
      rewrite: params.rewrite,
    });
  }

  return saveAtomicMemory(
    {
      userId: params.userId,
      content,
      category,
      scope,
      project,
      source,
      client: params.client,
      workspaceId,
      vaultId,
      memoryType,
      timing,
      validUntil,
      rewrite: params.rewrite,
    },
    { scope, project, workspaceId, vaultId, memoryType, gated },
  );
}

export async function saveExtractedDocumentMemory(params: {
  userId: string;
  workspaceId: string;
  vaultId?: string;
  content: string;
  category?: MemoryCategory;
  scope?: string;
  project?: string;
  validUntil?: string;
}): Promise<SaveMemoryResult> {
  const scope = normalizeScope(params.scope);
  const noProject = params.project === NO_PROJECT_FILTER_VALUE;
  const project = noProject ? undefined : normalizeProjectName(params.project);

  return saveAtomicMemory(
    {
      userId: params.userId,
      workspaceId: params.workspaceId,
      vaultId: params.vaultId,
      content: params.content,
      category: params.category,
      scope,
      project,
      source: "api",
      memoryType: "document",
      validUntil: params.validUntil,
    },
    {
      scope,
      project,
      workspaceId: params.workspaceId,
      vaultId: params.vaultId,
      memoryType: "document",
      skipLimitCheck: true,
      countTowardsUserLimit: false,
    },
  );
}

export async function saveCuratedCompanyMemory(params: {
  userId: string;
  workspaceId: string;
  vaultId?: string;
  content: string;
  category?: MemoryCategory;
  scope?: string;
  project?: string;
  source?: MemorySource;
  validUntil?: string;
}): Promise<SaveMemoryResult> {
  const scope = normalizeScope(params.scope);
  const noProject = params.project === NO_PROJECT_FILTER_VALUE;
  const project = noProject ? undefined : normalizeProjectName(params.project);

  return saveAtomicMemory(
    {
      userId: params.userId,
      workspaceId: params.workspaceId,
      vaultId: params.vaultId,
      content: params.content,
      category: params.category,
      scope,
      project,
      source: params.source ?? "api",
      memoryType: "company",
      validUntil: params.validUntil,
    },
    {
      scope,
      project,
      workspaceId: params.workspaceId,
      vaultId: params.vaultId,
      memoryType: "company",
      skipLimitCheck: true,
      countTowardsUserLimit: false,
    },
  );
}

async function saveAtomicMemory(
  params: SaveMemoryParams,
  options: AtomicSaveOptions,
): Promise<SaveMemoryResult> {
  const { userId, source, timing, validUntil } = params;
  const {
    scope,
    project,
    workspaceId,
    vaultId,
    memoryType = "member",
    skipLimitCheck = false,
    countTowardsUserLimit = true,
  } = options;
  // Personal memories (incl. ones extracted from transcripts) never keep secrets.
  // Context Vault document/company memories are left as written.
  let content = params.content;
  let redactedCount = 0;
  if (memoryType === "member") {
    const redacted = redactSecrets(params.content);
    if (redacted.count > 0 && isOnlySecret(redacted.text)) {
      return { id: "", status: "skipped", message: "Not saved: the content was only a secret.", redacted: redacted.count };
    }
    content = redacted.text;
    redactedCount = redacted.count;
  }
  const userValidUntil = validUntil ? new Date(validUntil) : undefined;
  // Facts from older conversations are valid from the day they were said, not the import time.
  const sourceDay = params.sourceDate?.slice(0, 10);
  const validFromDate =
    sourceDay && isValidDay(sourceDay) && sourceDay < dayOf(new Date())
      ? new Date(`${sourceDay}T00:00:00Z`)
      : new Date();

  // One decision request answers the quality gate (agent saves), "needs a rewrite?" and the expiry class; the
  // rewrite model only runs for unclear or time-bound notes that pass the gate.
  const checked = await (timing
    ? withTiming(timing, "precheck", () => precheckMemory(content, options.gated ? GATE_QUESTIONS : undefined))
    : precheckMemory(content, options.gated ? GATE_QUESTIONS : undefined));
  let verdict: GateVerdict | undefined;
  if (options.gated) {
    if (checked) verdict = verdictFrom(checked.extra as Parameters<typeof verdictFrom>[0]);
    else {
      logger.warn({ userId, project }, "agent memory gate unavailable, keeping");
      verdict = { keep: true };
    }
  }
  if (verdict && !verdict.keep) {
    logger.info({ userId, project, score: verdict.score }, "agent memory skipped by quality gate");
    return { id: "", status: "skipped", message: GATE_SKIP_MESSAGE, redacted: redactedCount };
  }
  const expandResult = await expandMemory(content, timing, { precheck: checked?.precheck ?? null, rewrite: params.rewrite });
  const expandedContent = expandResult.expandedContent;
  // A new memory the agent saved without a category gets the gate's classification; an update keeps the
  // existing memory's category unless the caller set one.
  const category = params.category;
  const insertCategory = category ?? verdict?.category;

  // Auto-TTL: only apply if user/agent did NOT explicitly provide validUntil
  const autoValidUntil =
    !userValidUntil && expandResult.suggestedTtlDays
      ? new Date(Date.now() + expandResult.suggestedTtlDays * 86400000)
      : undefined;
  const validUntilDate = userValidUntil ?? autoValidUntil;

  const embedding = await generateEmbedding(expandedContent, timing);

  const similarMemories = await (timing
    ? withTiming(timing, "find_similar", () =>
        findSimilarMemories(userId, embedding, undefined, scope, {
          workspaceId,
          vaultId,
          memoryType,
          project,
          acrossProjects: memoryType === "member",
        }),
      )
    : findSimilarMemories(userId, embedding, undefined, scope, {
        workspaceId,
        vaultId,
        memoryType,
        project,
        acrossProjects: memoryType === "member",
      }));

  if (similarMemories.length === 0) {
    const result = await (timing
      ? withTiming(timing, "db_insert", async () =>
          db.transaction(async (tx) => {
            if (!skipLimitCheck) {
              const limitCheck = await checkMemoryLimit(userId, {
                incrementBy: 1,
                tx,
                workspaceId,
              });
              if (!limitCheck.allowed) {
                return {
                  limitExceeded: true,
                  current: limitCheck.current,
                  limit: limitCheck.limit,
                };
              }
            }
            const [newMemory] = await tx
              .insert(memories)
              .values({
                userId,
                workspaceId,
                vaultId,
                scope,
                memoryType,
                content,
                embedding,
                category: insertCategory,
                project,
                source,
                client: params.client ?? null,
                ingestSessionId: params.ingestSessionId ?? null,
                validFrom: validFromDate,
                validUntil: validUntilDate,
              })
              .returning({ id: memories.id });
            if (countTowardsUserLimit)
              await incrementMemoryCount(userId, tx, workspaceId);
            return { limitExceeded: false, id: newMemory.id };
          }),
        )
      : db.transaction(async (tx) => {
          if (!skipLimitCheck) {
            const limitCheck = await checkMemoryLimit(userId, {
              incrementBy: 1,
              tx,
              workspaceId,
            });
            if (!limitCheck.allowed) {
              return {
                limitExceeded: true,
                current: limitCheck.current,
                limit: limitCheck.limit,
              };
            }
          }
          const [newMemory] = await tx
            .insert(memories)
            .values({
              userId,
              workspaceId,
              vaultId,
              scope,
              memoryType,
              content,
              embedding,
              category: insertCategory,
              project,
              source,
              client: params.client ?? null,
              ingestSessionId: params.ingestSessionId ?? null,
              validFrom: validFromDate,
              validUntil: validUntilDate,
            })
            .returning({ id: memories.id });
          if (countTowardsUserLimit)
            await incrementMemoryCount(userId, tx, workspaceId);
          return { limitExceeded: false, id: newMemory.id };
        }));

    if (result.limitExceeded) {
      logger.warn(
        { userId, current: result.current, limit: result.limit },
        "memory limit exceeded",
      );
      return {
        id: "",
        status: "limit_exceeded",
        current: result.current,
        limit: result.limit,
      };
    }

    logger.info(
      {
        memoryId: result.id,
        userId,
        scope,
        project,
        contentLength: content.length,
        status: "saved",
      },
      "memory created",
    );

    return {
      id: result.id!,
      status: "saved",
    };
  }

  const memoriesForClassification: SimilarMemoryForClassification[] =
    similarMemories.map((m, idx) => ({
      index: idx,
      content: m.content,
    }));

  const classification = await classifyWithSimilarMemories(
    memoriesForClassification,
    content,
    timing,
  );

  // Across the project boundary a match can be a duplicate or a related memory, never a replacement: a
  // project-specific fact must not overwrite a user-wide one (or the reverse). A user-wide save is not a duplicate of a
  // project-only memory either: it must stay visible in every project.
  const classified =
    (classification.targetIndex !== undefined ? similarMemories[classification.targetIndex] : undefined) ?? similarMemories[0];
  if (
    (classified.project ?? null) !== (project ?? null) &&
    (classification.action === "update" || (classification.action === "noop" && classified.project))
  ) {
    classification.action = "similar";
  }

  if (classification.action === "noop") {
    const targetMemory =
      (classification.targetIndex !== undefined
        ? similarMemories[classification.targetIndex]
        : undefined) ?? similarMemories[0];

    // Re-confirmation: only extend existing TTL-backed memories.
    // Duplicate saves should not introduce a TTL to permanent memories or shorten one.
    const suggestedRefresh =
      validUntilDate ??
      (expandResult.suggestedTtlDays
        ? new Date(Date.now() + expandResult.suggestedTtlDays * 86400000)
        : undefined);
    const refreshedValidUntil =
      targetMemory.validUntil && suggestedRefresh
        ? suggestedRefresh.getTime() > targetMemory.validUntil.getTime()
          ? suggestedRefresh
          : targetMemory.validUntil
        : undefined;

    if (refreshedValidUntil) {
      await db
        .update(memories)
        .set({ validUntil: refreshedValidUntil })
        .where(eq(memories.id, targetMemory.id));
    }

    logger.info(
      {
        existingMemoryId: targetMemory.id,
        userId,
        scope,
        project,
        contentLength: content.length,
        status: "duplicate",
        reason: classification.reason,
        ttlRefreshed: !!refreshedValidUntil,
      },
      "memory skipped (already exists)",
    );

    return {
      id: targetMemory.id,
      status: "duplicate",
      existingId: targetMemory.id,
    };
  }

  const targetMemory =
    (classification.targetIndex !== undefined
      ? similarMemories[classification.targetIndex]
      : undefined) ?? similarMemories[0];

  // An imported fact said on an earlier day must not replace a newer current memory.
  if (
    classification.action === "update" &&
    sourceDay &&
    isValidDay(sourceDay) &&
    sourceDay < dayOf(targetMemory.validFrom ?? targetMemory.createdAt)
  ) {
    logger.info({ userId, existingId: targetMemory.id, sourceDay }, "older fact skipped (newer memory exists)");
    return {
      id: targetMemory.id,
      status: "duplicate",
      existingId: targetMemory.id,
      message: "Not saved: a newer version of this memory already exists.",
    };
  }

  if (classification.action === "update") {
    const supersede = () =>
      db.transaction(async (tx) => {
        // Claim the target first: if a concurrent save already superseded it, this one must not fork the chain.
        const claimed = await tx
          .update(memories)
          .set({ isCurrent: false })
          .where(
            and(
              eq(memories.id, targetMemory.id),
              eq(memories.isCurrent, true),
              workspaceId
                ? eq(memories.workspaceId, workspaceId)
                : isNull(memories.workspaceId),
              vaultId ? eq(memories.vaultId, vaultId) : isNull(memories.vaultId),
              eq(memories.memoryType, memoryType),
              memoryType === "member" ? eq(memories.userId, userId) : undefined,
            ),
          )
          .returning({ id: memories.id });
        if (claimed.length === 0) return null;
        const [newMemory] = await tx
          .insert(memories)
          .values({
            userId,
            workspaceId,
            vaultId,
            scope: scope ?? targetMemory.scope,
            memoryType,
            content,
            embedding,
            category: category ?? targetMemory.category,
            project: project ?? targetMemory.project,
            source,
            client: params.client ?? null,
            ingestSessionId: params.ingestSessionId ?? null,
            supersedesId: targetMemory.id,
            rootId: targetMemory.rootId ?? targetMemory.id,
            version: targetMemory.version + 1,
            validFrom: validFromDate,
            validUntil: validUntilDate,
          })
          .returning({ id: memories.id });
        return newMemory.id;
      });
    const newMemoryId = await (timing ? withTiming(timing, "db_update", supersede) : supersede());
    if (!newMemoryId) {
      return {
        status: "duplicate",
        existingId: targetMemory.id,
        message: "Not saved: this memory was updated by another save at the same time.",
      };
    }

    logger.info(
      {
        memoryId: newMemoryId,
        supersededId: targetMemory.id,
        userId,
        scope,
        project,
        contentLength: content.length,
        status: "updated",
        reason: classification.reason,
      },
      "memory updated (superseded)",
    );

    return {
      id: newMemoryId,
      status: "updated",
      superseded: targetMemory.id,
    };
  }

  const relationType =
    classification.action === "extend" ? "extends" : "similar";
  const classificationStatus =
    classification.action === "extend" ? "extended" : "saved";

  const result = await (timing
    ? withTiming(timing, "db_insert_related", async () =>
        db.transaction(async (tx) => {
          if (!skipLimitCheck) {
            const limitCheck = await checkMemoryLimit(userId, {
              incrementBy: 1,
              tx,
              workspaceId,
            });
            if (!limitCheck.allowed) {
              return {
                limitExceeded: true,
                current: limitCheck.current,
                limit: limitCheck.limit,
              };
            }
          }
          const [newMemory] = await tx
            .insert(memories)
            .values({
              userId,
              workspaceId,
              vaultId,
              scope,
              memoryType,
              content,
              embedding,
              category: insertCategory,
              project,
              source,
              client: params.client ?? null,
              ingestSessionId: params.ingestSessionId ?? null,
              validFrom: validFromDate,
              validUntil: validUntilDate,
            })
            .returning({ id: memories.id });
          await tx.insert(memoryRelations).values({
            userId,
            workspaceId,
            vaultId,
            scope,
            sourceId: newMemory.id,
            targetId: targetMemory.id,
            relationType,
            strength: 1 - targetMemory.distance,
          });
          if (countTowardsUserLimit)
            await incrementMemoryCount(userId, tx, workspaceId);
          return { limitExceeded: false, id: newMemory.id };
        }),
      )
    : db.transaction(async (tx) => {
        if (!skipLimitCheck) {
          const limitCheck = await checkMemoryLimit(userId, {
            incrementBy: 1,
            tx,
            workspaceId,
          });
          if (!limitCheck.allowed) {
            return {
              limitExceeded: true,
              current: limitCheck.current,
              limit: limitCheck.limit,
            };
          }
        }
        const [newMemory] = await tx
          .insert(memories)
          .values({
            userId,
            workspaceId,
            vaultId,
            scope,
            memoryType,
            content,
            embedding,
            category: insertCategory,
            project,
            source,
            client: params.client ?? null,
            ingestSessionId: params.ingestSessionId ?? null,
            validFrom: validFromDate,
            validUntil: validUntilDate,
          })
          .returning({ id: memories.id });
        await tx.insert(memoryRelations).values({
          userId,
          workspaceId,
          vaultId,
          scope,
          sourceId: newMemory.id,
          targetId: targetMemory.id,
          relationType,
          strength: 1 - targetMemory.distance,
        });
        if (countTowardsUserLimit)
          await incrementMemoryCount(userId, tx, workspaceId);
        return { limitExceeded: false, id: newMemory.id };
      }));

  if (result.limitExceeded) {
    logger.warn(
      { userId, current: result.current, limit: result.limit },
      "memory limit exceeded",
    );
    return {
      id: "",
      status: "limit_exceeded",
      current: result.current,
      limit: result.limit,
    };
  }

  logger.info(
    {
      memoryId: result.id,
      relatedTo: targetMemory.id,
      relationType,
      userId,
      scope,
      project,
      contentLength: content.length,
      status: classificationStatus,
      reason: classification.reason,
    },
    `memory ${classificationStatus}`,
  );

  return {
    id: result.id!,
    status: classificationStatus,
  };
}

/** Queue one already-redacted transcript chunk for background extraction. */
export async function enqueueTranscriptChunk(params: {
  userId: string;
  workspaceId: string;
  content: string;
  sessionId: string;
  contentHash: string;
  client?: string;
  scope?: string;
  project?: string;
  date?: string;
  /** Latest day in the chunk; an older fact never supersedes a newer memory. */
  sourceDate?: string;
  source: MemorySource;
  ingestSessionId?: string;
}): Promise<SaveMemoryResult> {
  return enqueueLongMemorySource({
    ingestSessionId: params.ingestSessionId,
    userId: params.userId,
    workspaceId: params.workspaceId,
    content: params.content,
    source: params.source,
    client: params.client,
    scope: normalizeScope(params.scope),
    project: normalizeProjectName(params.project),
    memoryType: "member",
    transcript: { sessionId: params.sessionId, date: params.date, sourceDate: params.sourceDate },
    contentHash: params.contentHash,
  });
}

function estimateReservedMemorySlots(content: string): number {
  return Math.min(
    MAX_RESERVED_MEMORY_SLOTS,
    Math.max(2, Math.ceil(content.length / ESTIMATED_CHARS_PER_MEMORY)),
  );
}

async function enqueueLongMemorySource(
  params: SaveMemoryParams & {
    scope?: string;
    project?: string;
    transcript?: { sessionId: string; date?: string; sourceDate?: string };
    contentHash?: string;
    /** A long note an AI agent saved: strict extraction (durable knowledge only). */
    agentNote?: boolean;
  },
): Promise<SaveMemoryResult> {
  // Transcript chunks are mostly chatter; reserving 25 slots per chunk would lock users out. An agent note is
  // one save, so it reserves what the strict extractor can return at most, and every extracted fact fits.
  const reservedSlots =
    params.agentNote || params.transcript
      ? Math.min(MAX_TRANSCRIPT_CHUNK_SLOTS, estimateReservedMemorySlots(params.content))
      : estimateReservedMemorySlots(params.content);
  const payload: MemorySourcePayload = {
    content: params.content,
    validUntil: params.validUntil ?? null,
    ...(params.client ? { client: params.client } : {}),
    ...(params.rewrite ? { rewrite: params.rewrite } : {}),
    ...(params.transcript
      ? {
          mode: "transcript" as const,
          sessionId: params.transcript.sessionId,
          date: params.transcript.date,
          sourceDate: params.transcript.sourceDate,
        }
      : params.agentNote
        ? { mode: "agent_note" as const, date: new Date().toISOString().slice(0, 10) }
        : {}),
  };

  const result = await db.transaction(async (tx) => {
    const limitCheck = await checkMemoryLimit(params.userId, {
      incrementBy: reservedSlots,
      tx,
      workspaceId: params.workspaceId,
    });
    if (!limitCheck.allowed) {
      return {
        limitExceeded: true,
        current: limitCheck.current,
        limit: limitCheck.limit,
      };
    }

    const [memorySource] = await tx
      .insert(memorySources)
      .values({
        userId: params.userId,
        workspaceId: params.workspaceId,
        vaultId: params.vaultId,
        scope: params.scope,
        project: params.project,
        category: params.category,
        source: params.source,
        sourceType: "text",
        status: "pending",
        reservedSlots,
        contentHash: params.contentHash,
        ingestSessionId: params.ingestSessionId,
        title: params.transcript ? `transcript:${params.transcript.sessionId}`.slice(0, 200) : undefined,
        payload: {
          ...payload,
          memoryType: params.memoryType === "user" ? "member" : (params.memoryType ?? "member"),
        },
        updatedAt: new Date(),
      })
      .returning({
        id: memorySources.id,
        reservedSlots: memorySources.reservedSlots,
      });

    return {
      limitExceeded: false,
      id: memorySource.id,
      reservedSlots: memorySource.reservedSlots,
    };
  });

  if (result.limitExceeded) {
    logger.warn(
      {
        userId: params.userId,
        current: result.current,
        limit: result.limit,
        reservedSlots,
      },
      "memory limit exceeded for long-content save",
    );
    return {
      id: "",
      status: "limit_exceeded",
      current: result.current,
      limit: result.limit,
    };
  }

  logger.info(
    {
      memorySourceId: result.id,
      userId: params.userId,
      scope: params.scope,
      project: params.project,
      contentLength: params.content.length,
      reservedSlots: result.reservedSlots,
      status: "accepted",
    },
    "long-content memory accepted for background processing",
  );

  kickMemorySourceProcessor();

  return {
    jobId: result.id!,
    status: "accepted",
    message:
      "Memory accepted for processing. Large content will be extracted into atomic memories shortly.",
    reservedSlots: result.reservedSlots,
  };
}

async function claimNextPendingMemorySource() {
  const staleBefore = new Date(Date.now() - MEMORY_SOURCE_STALE_AFTER_MS);
  const [candidate] = await db
    .select({ id: memorySources.id })
    .from(memorySources)
    .where(
      and(
        eq(memorySources.sourceType, "text"),
        isNull(memorySources.vaultId),
        or(
          eq(memorySources.status, "pending"),
          and(
            eq(memorySources.status, "processing"),
            lt(memorySources.updatedAt, staleBefore),
          ),
        ),
      ),
    )
    .orderBy(asc(memorySources.createdAt))
    .limit(1);

  if (!candidate) {
    return null;
  }

  const [claimed] = await db
    .update(memorySources)
    .set({
      status: "processing",
      startedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(memorySources.id, candidate.id),
        or(
          eq(memorySources.status, "pending"),
          and(
            eq(memorySources.status, "processing"),
            lt(memorySources.updatedAt, staleBefore),
          ),
        ),
      ),
    )
    .returning();

  return claimed ?? null;
}

async function processMemorySource(memorySource: MemorySourceRow) {
  const payload = memorySource.payload as MemorySourcePayload;
  // Transcripts use a strict extractor (durable knowledge only, with a category per memory);
  // they reserve few slots up front, so extra facts are saved only within the plan limit.
  const candidateMemories: TranscriptMemory[] =
    payload.mode === "transcript" || payload.mode === "agent_note"
      ? await extractTranscriptMemories(payload.content, payload.date, payload.mode === "agent_note" ? "note" : "transcript")
      : (await extractAtomicMemories(payload.content))
          .slice(0, memorySource.reservedSlots)
          .map((content) => ({ content }));

  if (candidateMemories.length === 0) {
    await db
      .update(memorySources)
      .set({
        status: "completed",
        completedAt: new Date(),
        updatedAt: new Date(),
        error: null,
        payload: {
          contentLength: payload.content.length,
          validUntil: payload.validUntil ?? null,
          extractedCount: 0,
        },
      })
      .where(eq(memorySources.id, memorySource.id));
    return;
  }

  let processed = 0;
  for (const [index, candidate] of candidateMemories.entries()) {
    const saved = await saveAtomicMemory(
      {
        userId: memorySource.userId,
        workspaceId: memorySource.workspaceId ?? undefined,
        content: candidate.content,
        category: (memorySource.category as MemoryCategory | null) ?? candidate.category,
        scope: memorySource.scope ?? undefined,
        project: memorySource.project ?? undefined,
        source: memorySource.source as MemorySource,
        client: payload.client,
        memoryType: payload.memoryType === "user" ? "member" : (payload.memoryType ?? "member"),
        validUntil: payload.validUntil ?? undefined,
        rewrite: payload.rewrite,
        vaultId: memorySource.vaultId ?? undefined,
        sourceDate: payload.mode === "transcript" ? (payload.sourceDate ?? payload.date) : undefined,
        ingestSessionId: memorySource.ingestSessionId ?? undefined,
      },
      {
        scope: memorySource.scope ?? undefined,
        project: memorySource.project ?? undefined,
        workspaceId: memorySource.workspaceId ?? undefined,
        vaultId: memorySource.vaultId ?? undefined,
        memoryType: payload.memoryType === "user" ? "member" : (payload.memoryType ?? "member"),
        skipLimitCheck: index < memorySource.reservedSlots,
      },
    );
    if (saved.status === "limit_exceeded") break;
    processed++;

    await db
      .update(memorySources)
      .set({ updatedAt: new Date() })
      .where(eq(memorySources.id, memorySource.id));
  }

  if (processed < candidateMemories.length) {
    logger.warn(
      { memorySourceId: memorySource.id, userId: memorySource.userId, dropped: candidateMemories.length - processed },
      "memory limit reached while saving extracted facts",
    );
  }

  await db
    .update(memorySources)
    .set({
      status: "completed",
      completedAt: new Date(),
      updatedAt: new Date(),
      error: null,
      payload: {
        contentLength: payload.content.length,
        validUntil: payload.validUntil ?? null,
        extractedCount: processed,
        // Facts not saved because the plan limit was reached (visible on the job for follow-up).
        ...(processed < candidateMemories.length
          ? { droppedForLimit: candidateMemories.length - processed }
          : {}),
      },
    })
    .where(eq(memorySources.id, memorySource.id));

  try {
    const userApiKeys = await db
      .select({ keyHash: apiKeys.keyHash })
      .from(apiKeys)
      .where(eq(apiKeys.userId, memorySource.userId));

    await Promise.all(
      userApiKeys.map((apiKeyRow) => invalidateApiKey(apiKeyRow.keyHash)),
    );

    await invalidateCachedProfile(
      memorySource.userId,
      memorySource.workspaceId ?? undefined,
      memorySource.scope ?? undefined,
      memorySource.project ?? undefined,
    );
  } catch (error) {
    logger.error(
      {
        memorySourceId: memorySource.id,
        userId: memorySource.userId,
        errorMessage: error instanceof Error ? error.message : String(error),
      },
      "post-processing cache invalidation failed",
    );
  }
}

/** Processes pending jobs until none are left. True when it found work (or another drain is already running). */
async function drainPendingMemorySources(): Promise<boolean> {
  if (memorySourceProcessorRunning) {
    return true;
  }

  memorySourceProcessorRunning = true;
  let processed = 0;

  try {
    let emptyClaims = 0;
    while (true) {
      const memorySource = await claimNextPendingMemorySource();
      if (!memorySource) {
        emptyClaims += 1;
        if (emptyClaims >= 2) {
          break;
        }
        continue;
      }

      emptyClaims = 0;
      processed++;

      try {
        await processMemorySource(memorySource);
      } catch (error) {
        await db
          .update(memorySources)
          .set({
            status: "failed",
            completedAt: new Date(),
            updatedAt: new Date(),
            error: error instanceof Error ? error.message : String(error),
          })
          .where(eq(memorySources.id, memorySource.id));

        logger.error(
          {
            memorySourceId: memorySource.id,
            userId: memorySource.userId,
            errorMessage:
              error instanceof Error ? error.message : String(error),
          },
          "background long-content memory processing failed",
        );
      }
    }
  } finally {
    memorySourceProcessorRunning = false;
  }
  return processed > 0;
}

function scheduleDrainPendingMemorySources() {
  void drainPendingMemorySources().catch((error) => {
    logger.error(
      {
        errorMessage: error instanceof Error ? error.message : String(error),
      },
      "memory source processor loop failed",
    );
  });
}

function kickMemorySourceProcessor() {
  if (memorySourceProcessorStarted) {
    scheduleDrainPendingMemorySources();
  }
}

export function startMemorySourceProcessor() {
  if (memorySourceProcessorStarted) {
    return;
  }

  memorySourceProcessorStarted = true;
  startAdaptivePoll("memory-sources", drainPendingMemorySources, MEMORY_SOURCE_POLL_INTERVAL_MS, MAX_IDLE_POLL_INTERVAL_MS);
}

interface SimilarMemoryResult {
  id: string;
  content: string;
  category: string | null;
  scope: string | null;
  project: string | null;
  rootId: string | null;
  version: number;
  validUntil: Date | null;
  validFrom: Date | null;
  createdAt: Date;
  distance: number;
}

const dayOf = (date: Date) => date.toISOString().slice(0, 10);

export async function findSimilarMemories(
  userId: string,
  embedding: number[],
  excludeId?: string,
  scope?: string,
  namespace?: {
    workspaceId?: string;
    vaultId?: string;
    memoryType?: "member" | "user" | "document" | "company";
    project?: string;
    /** Also match across the project boundary: project and user-wide (no project) memories. */
    acrossProjects?: boolean;
  },
): Promise<SimilarMemoryResult[]> {
  const start = performance.now();
  const distance = cosineDistance(memories.embedding, embedding);
  const normalizedScope = normalizeScope(scope);
  const effectiveMemoryType =
    namespace?.memoryType === "user" ? "member" : (namespace?.memoryType ?? "member");

  const conditions = [
    namespace?.workspaceId
      ? eq(memories.workspaceId, namespace.workspaceId)
      : eq(memories.userId, userId),
    eq(memories.isCurrent, true),
    isNull(memories.deletedAt),
    sql`(${memories.validUntil} IS NULL OR ${memories.validUntil} > NOW())`,
    lt(distance, SIMILARITY_THRESHOLD),
    eq(
      memories.memoryType,
      effectiveMemoryType,
    ),
    // In-progress notes have their own latest-wins chain; never dedupe facts against them.
    sql`${memories.kind} IS DISTINCT FROM 'handoff'`,
  ];

  if (effectiveMemoryType === "member") {
    conditions.push(eq(memories.userId, userId));
  }

  if (!namespace?.workspaceId) {
    conditions.push(isNull(memories.workspaceId));
  }
  if (namespace?.vaultId) {
    conditions.push(eq(memories.vaultId, namespace.vaultId));
  } else if (effectiveMemoryType === "member") {
    conditions.push(isNull(memories.vaultId));
  }

  conditions.push(
    normalizedScope
      ? eq(memories.scope, normalizedScope)
      : isNull(memories.scope),
  );
  if (namespace?.acrossProjects) {
    // A project save also sees user-wide memories; a user-wide save sees every project.
    if (namespace.project) conditions.push(or(eq(memories.project, namespace.project), isNull(memories.project))!);
  } else if (namespace && "project" in namespace) {
    conditions.push(
      namespace.project
        ? eq(memories.project, namespace.project)
        : isNull(memories.project),
    );
  }

  // Exclude specific memory if provided (used in updateMemory)
  if (excludeId) {
    conditions.push(ne(memories.id, excludeId));
  }

  const results = await db
    .select({
      id: memories.id,
      content: memories.content,
      category: memories.category,
      scope: memories.scope,
      project: memories.project,
      rootId: memories.rootId,
      version: memories.version,
      validUntil: memories.validUntil,
      validFrom: memories.validFrom,
      createdAt: memories.createdAt,
      distance,
    })
    .from(memories)
    .where(and(...conditions))
    .orderBy(asc(distance))
    .limit(SIMILAR_MEMORIES_LIMIT);

  const duration = Math.round(performance.now() - start);

  logger.debug(
    {
      userId,
      scope: normalizedScope,
      duration,
      found: results.length,
      excludeId,
      topSimilarity:
        results.length > 0
          ? Math.round((1 - (results[0].distance as number)) * 100) / 100
          : undefined,
    },
    "similar memories search completed",
  );

  return results as SimilarMemoryResult[];
}

/** Multiplier for a memory's rerank score from the user's negative feedback (never a boost: scores are absolute). */
function feedbackPenalty(fb?: { helpful: number; not_helpful: number; outdated: number; wrong: number }): number {
  if (!fb) return 1;
  if (fb.wrong > 0) return 0.3;
  if (fb.outdated > 0) return 0.5;
  if (fb.not_helpful > fb.helpful) return 0.7;
  return 1;
}

const QUERY_EMBEDDING_CACHE_SIZE = 500;
const queryEmbeddings = new Map<string, Promise<number[]>>();

/** Query embeddings, cached per workspace in this process (retries and repeated questions skip the model call). */
export function cachedQueryEmbedding(owner: string, query: string, timing?: TimingContext): Promise<number[]> {
  const key = `${owner}\u0000${query}`;
  const hit = queryEmbeddings.get(key);
  if (hit) {
    queryEmbeddings.delete(key);
    queryEmbeddings.set(key, hit);
    return hit;
  }
  const pending = generateEmbedding(query, timing);
  queryEmbeddings.set(key, pending);
  pending.catch(() => {
    if (queryEmbeddings.get(key) === pending) queryEmbeddings.delete(key);
  });
  if (queryEmbeddings.size > QUERY_EMBEDDING_CACHE_SIZE) {
    const oldest = queryEmbeddings.keys().next().value;
    if (oldest !== undefined) queryEmbeddings.delete(oldest);
  }
  return pending;
}

export async function searchMemories(
  params: SearchMemoriesParams,
): Promise<SearchMemoryResponse> {
  const { userId, workspaceId, vaultId, query, limit = 5, category, timing } =
    params;
  const scope = normalizeScope(params.scope);
  const scopes = params.scopes
    ?.map((value) => normalizeScope(value))
    .filter((value): value is string => !!value);
  const noProject = params.project === NO_PROJECT_FILTER_VALUE;
  const project = noProject ? undefined : normalizeProjectName(params.project);
  // A reranked search lets the reranker decide relevance, so the vector stage only needs to be a loose net: long,
  // noisy prompts often have no memory within the strict distance, and their answers were lost before ranking.
  // Reranking covers at most MAX_RERANK_CANDIDATES; larger requests keep the fused order (and the strict cutoff).
  const rerank = Boolean(params.rerank) && limit <= MAX_RERANK_CANDIDATES;
  const threshold = params.threshold ?? (rerank ? RERANK_SEARCH_THRESHOLD : SEARCH_THRESHOLD);
  const memoryTypes = params.memoryTypes?.length
    ? params.memoryTypes
    : ["member"];
  const activeMemoryCondition = sql`(${memories.validUntil} IS NULL OR ${memories.validUntil} > NOW())`;
  // A reranked search scores a deeper pool than it shows; otherwise each branch fetches 2x the display limit.
  const branchLimit = rerank ? RERANK_BRANCH_DEPTH : Math.max(limit * 2, 10);

  const runVectorSearch = async (embedding: number[]) => {
    const distance = cosineDistance(memories.embedding, embedding);
    const conditions = [
      workspaceId
        ? eq(memories.workspaceId, workspaceId)
        : eq(memories.userId, userId),
      eq(memories.isCurrent, true),
      isNull(memories.deletedAt),
      activeMemoryCondition,
      lt(distance, threshold),
      scopes && scopes.length > 0
        ? inArray(memories.scope, scopes)
        : scope
          ? eq(memories.scope, scope)
          : isNull(memories.scope),
    ];
    if (params.visibleUserId) {
      conditions.push(eq(memories.userId, params.visibleUserId));
    }
    if (!workspaceId) conditions.push(isNull(memories.workspaceId));
    if (vaultId) conditions.push(eq(memories.vaultId, vaultId));
    else if (memoryTypes.includes("member")) {
      conditions.push(isNull(memories.vaultId));
    }
    conditions.push(
      memoryTypes.length === 1
        ? eq(memories.memoryType, memoryTypes[0])
        : sql`${memories.memoryType} IN (${sql.join(
            memoryTypes.map((type) => sql`${type}`),
            sql`, `,
          )})`,
    );
    if (category) conditions.push(eq(memories.category, category));
    if (noProject) conditions.push(isNull(memories.project));
    else if (project && params.includeUnprojected) conditions.push(or(eq(memories.project, project), isNull(memories.project))!);
    else if (project) conditions.push(eq(memories.project, project));
    if (params.excludeHandoffs) conditions.push(sql`${memories.kind} IS DISTINCT FROM 'handoff'`);
    if (params.excludeIds?.length) conditions.push(notInArray(memories.id, params.excludeIds));

    return db
      .select({
        id: memories.id,
        content: memories.content,
        category: memories.category,
        scope: memories.scope,
        project: memories.project,
        memoryType: memories.memoryType,
        rootId: memories.rootId,
        version: memories.version,
        client: memories.client,
        kind: memories.kind,
        createdAt: memories.createdAt,
        distance: sql<number>`${distance}`,
      })
      .from(memories)
      .where(and(...conditions))
      .orderBy(asc(distance))
      .limit(branchLimit);
  };

  const runFtsSearch = async (queryText: string) => {
    const conditions = [
      workspaceId
        ? eq(memories.workspaceId, workspaceId)
        : eq(memories.userId, userId),
      eq(memories.isCurrent, true),
      isNull(memories.deletedAt),
      activeMemoryCondition,
      sql`content_tsv @@ plainto_tsquery('english', ${queryText})`,
      scopes && scopes.length > 0
        ? inArray(memories.scope, scopes)
        : scope
          ? eq(memories.scope, scope)
          : isNull(memories.scope),
    ];
    if (params.visibleUserId) {
      conditions.push(eq(memories.userId, params.visibleUserId));
    }
    if (!workspaceId) conditions.push(isNull(memories.workspaceId));
    if (vaultId) conditions.push(eq(memories.vaultId, vaultId));
    else if (memoryTypes.includes("member")) {
      conditions.push(isNull(memories.vaultId));
    }
    conditions.push(
      memoryTypes.length === 1
        ? eq(memories.memoryType, memoryTypes[0])
        : sql`${memories.memoryType} IN (${sql.join(
            memoryTypes.map((type) => sql`${type}`),
            sql`, `,
          )})`,
    );
    if (category) conditions.push(eq(memories.category, category));
    if (noProject) conditions.push(isNull(memories.project));
    else if (project && params.includeUnprojected) conditions.push(or(eq(memories.project, project), isNull(memories.project))!);
    else if (project) conditions.push(eq(memories.project, project));
    if (params.excludeHandoffs) conditions.push(sql`${memories.kind} IS DISTINCT FROM 'handoff'`);
    if (params.excludeIds?.length) conditions.push(notInArray(memories.id, params.excludeIds));

    const tsRank = sql<number>`ts_rank(content_tsv, plainto_tsquery('english', ${queryText}))`;

    return db
      .select({
        id: memories.id,
        content: memories.content,
        category: memories.category,
        scope: memories.scope,
        project: memories.project,
        memoryType: memories.memoryType,
        rootId: memories.rootId,
        version: memories.version,
        client: memories.client,
        kind: memories.kind,
        createdAt: memories.createdAt,
        rank: tsRank,
      })
      .from(memories)
      .where(and(...conditions))
      .orderBy(desc(tsRank))
      .limit(branchLimit);
  };

  const searchStart = performance.now();

  // Step 1: the original query. Full-text search doesn't need the embedding, so it runs while the embedding is
  // generated; for reranked searches a fast clarity check runs alongside too, and a vague query starts its rewrite
  // right away (the no-op catches only avoid unhandled rejections when an earlier await fails first).
  const owner = workspaceId ?? userId;
  const variantsAllowed = params.expandVariants ?? (rerank ? params.rewrite === "auto" : params.rewrite !== "off");
  const vagueQuery = rerank && variantsAllowed && params.expandVariants === undefined ? queryNeedsRewrite(query) : Promise.resolve(false);
  const earlyVariants = vagueQuery.then((vague) => (vague ? generateQueryVariants(query, timing) : null));
  earlyVariants.catch(() => undefined);
  const ftsPromise = runFtsSearch(query);
  ftsPromise.catch(() => undefined);
  const originalEmbedding = await cachedQueryEmbedding(owner, query, timing);
  const [originalResults, ftsResults] = await Promise.all([runVectorSearch(originalEmbedding), ftsPromise]);

  let validVariants: string[] = [];
  let variantResults: Array<typeof originalResults> = [];
  let ftsVariantResults: Array<typeof ftsResults> = [];
  let allResults = [originalResults, ftsResults];

  const sparse = new Set(allResults.flat().map((row) => row.id)).size < Math.min(limit, 3);
  const queryVariants = !variantsAllowed
    ? null
    : ((await earlyVariants.catch(() => null)) ?? (sparse ? await generateQueryVariants(query, timing) : null));
  if (queryVariants) {
    validVariants = [...new Set(queryVariants.map((v) => v.trim()).filter((v) => v && v !== query.trim()))];
    // A variant whose embedding fails is skipped instead of failing the whole search.
    const variantEmbeddings = await Promise.all(
      validVariants.map((variant) => cachedQueryEmbedding(owner, variant, timing).catch(() => null)),
    );
    const searchVariants = () =>
      Promise.all([
        Promise.all(variantEmbeddings.filter((emb): emb is number[] => emb !== null).map((emb) => runVectorSearch(emb))),
        Promise.all(validVariants.map((variant) => runFtsSearch(variant))),
      ]);
    [variantResults, ftsVariantResults] = await (timing ? withTiming(timing, "db_search_variants", searchVariants) : searchVariants());
    allResults = [
      originalResults,
      ...variantResults,
      ftsResults,
      ...ftsVariantResults,
    ];
  }

  // Combine all results via Reciprocal Rank Fusion (RRF)
  const fusedScores = new Map<
    string,
    {
      score: number;
      row: {
        id: string;
        content: string;
        category: string | null;
        scope: string | null;
        project: string | null;
        memoryType: string;
        createdAt: Date;
        rootId: string | null;
        version: number;
        client: string | null;
        kind: string | null;
      };
    }
  >();
  const rrfK = 60;

  for (const resultSet of allResults) {
    resultSet.forEach((row, index) => {
      const rrfScore = 1 / (rrfK + index + 1);
      const existing = fusedScores.get(row.id);
      fusedScores.set(row.id, {
        score: (existing?.score ?? 0) + rrfScore,
        row: existing?.row ?? {
          id: row.id,
          content: row.content,
          category: row.category,
          scope: row.scope,
          project: row.project,
          memoryType: row.memoryType,
          createdAt: row.createdAt,
          rootId: row.rootId,
          version: row.version,
          client: row.client,
          kind: row.kind,
        },
      });
    });
  }

  // Apply feedback-based scoring multipliers
  const candidateIds = Array.from(fusedScores.keys());
  let feedbackMap = new Map<
    string,
    { helpful: number; not_helpful: number; outdated: number; wrong: number }
  >();

  if (candidateIds.length > 0) {
    const feedbackRows = await db
      .select({
        memoryId: memoryFeedback.memoryId,
        type: memoryFeedback.type,
        count: sql<number>`count(*)::int`,
      })
      .from(memoryFeedback)
      .where(
        and(
          sql`${memoryFeedback.memoryId} IN (${sql.join(
            candidateIds.map((id) => sql`${id}`),
            sql`, `,
          )})`,
          eq(memoryFeedback.userId, userId),
          sql`(${memoryFeedback.context} IS NULL OR ${memoryFeedback.context} NOT LIKE '%"correction":true%')`,
        ),
      )
      .groupBy(memoryFeedback.memoryId, memoryFeedback.type);

    for (const row of feedbackRows) {
      const existing = feedbackMap.get(row.memoryId) ?? {
        helpful: 0,
        not_helpful: 0,
        outdated: 0,
        wrong: 0,
      };
      const fbType = row.type as string;
      if (fbType === "helpful") existing.helpful = row.count;
      else if (fbType === "not_helpful") existing.not_helpful = row.count;
      else if (fbType === "outdated") existing.outdated = row.count;
      else if (fbType === "wrong") existing.wrong = row.count;
      feedbackMap.set(row.memoryId, existing);
    }
  }

  for (const [id, entry] of fusedScores) {
    const fb = feedbackMap.get(id);
    if (!fb) continue;

    let multiplier = 1.0;
    if (fb.wrong > 0) {
      multiplier = 0.3;
    } else if (fb.outdated > 0) {
      multiplier = 0.5;
    } else if (fb.not_helpful > fb.helpful) {
      multiplier = 0.7;
    } else if (fb.helpful > 0 && fb.not_helpful === 0) {
      multiplier = 1.1;
    }

    fusedScores.set(id, { ...entry, score: entry.score * multiplier });
  }

  const excluded = new Set(params.excludeIds ?? []);
  const ranked = Array.from(fusedScores.values())
    .filter((entry) => !excluded.has(entry.row.id))
    .sort((a, b) => b.score - a.score);
  const topScore = ranked.length > 0 ? ranked[0].score : 0;
  let merged: Array<{ row: (typeof ranked)[number]["row"]; score: number; relevance: number }> = ranked
    .slice(0, limit)
    .map((entry) => ({ ...entry, relevance: topScore > 0 ? Math.round((entry.score / topScore) * 100) / 100 : 0 }));
  let reranked = false;
  if (rerank && ranked.length > 0) {
    const pool = ranked.slice(0, Math.min(Math.max(limit, RERANK_CANDIDATES), MAX_RERANK_CANDIDATES));
    const score = async (): Promise<number[]> => {
      if (params.rerankModel === "direct") {
        const r = await rerankDocuments({ query, documents: pool.map((entry) => entry.row.content), topN: pool.length });
        const byIndex = new Array<number>(pool.length).fill(0);
        for (const x of r) byIndex[x.index] = x.relevanceScore;
        return byIndex;
      }
      return rerankMemories({
        query,
        project: normalizeProjectName(params.projectHint) ?? project,
        candidates: pool.map(({ row }) => ({ content: row.content, project: row.project, category: row.category, createdAt: row.createdAt })),
      });
    };
    try {
      const scores = await (timing ? withTiming(timing, "rerank", score) : score());
      const minRelevance = params.minRelevance ?? MIN_RERANK_RELEVANCE;
      merged = pool
        // The user's own "wrong" / "outdated" / "not helpful" feedback still counts after reranking.
        .map((entry, index) => ({ ...entry, rerankScore: (scores[index] ?? 0) * feedbackPenalty(feedbackMap.get(entry.row.id)), index }))
        // Exact scores order and filter (rounding is for display only); the fused order breaks ties.
        .sort((a, b) => b.rerankScore - a.rerankScore || a.index - b.index)
        .filter((entry) => entry.rerankScore >= minRelevance)
        .slice(0, limit)
        .map(({ index: _index, rerankScore, ...entry }) => ({ ...entry, relevance: Math.round(rerankScore * 100) / 100 }));
      reranked = true;
    } catch (error) {
      logger.warn({ userId, errorMessage: error instanceof Error ? error.message : String(error) }, "memory rerank failed");
      // Automatic recall injects nothing rather than unranked guesses; explicit search keeps the fused order, minus
      // matches that only the loose reranker-stage vector net let in.
      if (params.onRerankFailure === "empty") merged = [];
      else if (params.threshold === undefined) {
        const strict = new Set([
          ...[originalResults, ...variantResults].flat().filter((row) => Number(row.distance) < SEARCH_THRESHOLD).map((row) => row.id),
          ...[ftsResults, ...ftsVariantResults].flat().map((row) => row.id),
        ]);
        const kept = ranked.filter((entry) => strict.has(entry.row.id)).slice(0, limit);
        const best = kept[0]?.score ?? 0;
        merged = kept.map((entry) => ({ ...entry, relevance: best > 0 ? Math.round((entry.score / best) * 100) / 100 : 0 }));
      }
    }
  }

  const searchDuration = Math.round(performance.now() - searchStart);

  const previousByRoot = await getPreviousVersions(
    merged.map(({ row }) => row),
    { userId: params.visibleUserId ?? userId, workspaceId },
  );

  const memoriesWithRelevance: MemoryWithRelevance[] = merged.map(
    ({ row, relevance }) => ({
      id: row.id,
      content: row.content,
      category: row.category as MemoryCategory | undefined,
      scope: row.scope ?? undefined,
      project: row.project ?? undefined,
      memoryType: row.memoryType as "user" | "document" | "company",
      relevance,
      createdAt: row.createdAt,
      ...(row.client ? { client: row.client } : {}),
      ...(row.kind === "handoff" ? { kind: "handoff" as const } : {}),
      ...(row.rootId && previousByRoot.get(row.rootId)?.length
        ? { previous: previousByRoot.get(row.rootId) }
        : {}),
    }),
  );

  logger.info(
    {
      userId,
      queryLength: query.length,
      variantCount: validVariants.length,
      totalQueries: validVariants.length + 1,
      scope,
      project,
      category,
      threshold,
      ftsResultsCount: ftsResults.length,
      ftsVariantResultsCount: ftsVariantResults.reduce(
        (sum, resultSet) => sum + resultSet.length,
        0,
      ),
      resultsCount: memoriesWithRelevance.length,
      topScore: topScore > 0 ? Math.round(topScore * 1000) / 1000 : undefined,
      reranked,
      searchDuration,
    },
    "memory search completed",
  );

  return {
    found: memoriesWithRelevance.length,
    memories: memoriesWithRelevance,
  };
}

const MAX_PREVIOUS_VERSIONS = 3;

/** Older versions (newest first) for memories that superseded something. */
async function getPreviousVersions(
  rows: Array<{ id: string; rootId: string | null; version: number }>,
  owner: { userId: string; workspaceId?: string },
): Promise<Map<string, MemoryVersionSummary[]>> {
  const versioned = rows.filter((row) => row.rootId && row.version > 1);
  const result = new Map<string, MemoryVersionSummary[]>();
  if (versioned.length === 0) return result;

  const rootIds = [...new Set(versioned.map((row) => row.rootId!))];
  const olderRows = await db
    .select({
      rootId: sql<string>`COALESCE(${memories.rootId}, ${memories.id})`,
      content: memories.content,
      createdAt: memories.createdAt,
      client: memories.client,
      version: memories.version,
    })
    .from(memories)
    .where(
      and(
        or(inArray(memories.rootId, rootIds), inArray(memories.id, rootIds)),
        eq(memories.isCurrent, false),
        isNull(memories.deletedAt),
        eq(memories.userId, owner.userId),
        owner.workspaceId
          ? eq(memories.workspaceId, owner.workspaceId)
          : isNull(memories.workspaceId),
      ),
    )
    .orderBy(desc(memories.version));

  for (const row of olderRows) {
    const list = result.get(row.rootId) ?? [];
    if (list.length >= MAX_PREVIOUS_VERSIONS) continue;
    list.push({
      // Older rows may predate redaction.
      content: redactSecrets(row.content).text,
      createdAt: row.createdAt,
      ...(row.client ? { client: row.client } : {}),
    });
    result.set(row.rootId, list);
  }
  return result;
}

interface UpdateMemoryParams {
  userId: string;
  workspaceId: string;
  memoryId: string;
  content?: string;
  category?: MemoryCategory;
  scope?: string;
  project?: string;
  timing?: TimingContext;
}

interface UpdateMemoryResult {
  success: boolean;
  memory?: {
    id: string;
    content: string;
    category: string | null;
    scope: string | null;
    project: string | null;
  };
  superseded?: string;
  relatedTo?: string;
  error?: string;
}

export async function updateMemory(
  params: UpdateMemoryParams,
): Promise<UpdateMemoryResult> {
  const { userId, workspaceId, memoryId, category, timing } = params;
  const content = params.content ? redactSecrets(params.content).text : undefined;
  const scope = normalizeScope(params.scope);
  const project = normalizeProjectName(params.project);
  const start = performance.now();

  // 1. Fetch existing memory
  const [existing] = await db
    .select()
    .from(memories)
    .where(
      and(
        eq(memories.id, memoryId),
        eq(memories.userId, userId),
        eq(memories.workspaceId, workspaceId),
        isNull(memories.vaultId),
        eq(memories.memoryType, "member"),
        eq(memories.isCurrent, true),
        isNull(memories.deletedAt),
        scope ? eq(memories.scope, scope) : isNull(memories.scope),
      ),
    );

  if (!existing) {
    logger.warn({ userId, memoryId }, "update failed - memory not found");
    return { success: false, error: "Memory not found" };
  }

  // 2. If only category/project changed, simple update
  if (!content || content === existing.content) {
    const [updated] = await db
      .update(memories)
      .set({
        category: category ?? existing.category,
        project: project ?? existing.project,
      })
      .where(eq(memories.id, memoryId))
      .returning({
        id: memories.id,
        content: memories.content,
        category: memories.category,
        scope: memories.scope,
        project: memories.project,
      });

    const duration = Math.round(performance.now() - start);
    logger.info(
      {
        memoryId,
        userId,
        scope,
        duration,
        updatedFields: ["category", "project"],
      },
      "memory metadata updated",
    );

    return { success: true, memory: updated };
  }

  // 3. Content changed - run through classification flow
  const expandResult = await expandMemory(content, timing);
  const expandedContent = expandResult.expandedContent;
  const embedding = await generateEmbedding(expandedContent, timing);

  // Find similar memories, EXCLUDING current memory
  const similarMemories = await findSimilarMemories(
    userId,
    embedding,
    memoryId,
    scope,
    { workspaceId, memoryType: "member" },
  );

  // 4. If no similar memories, just update in place
  if (similarMemories.length === 0) {
    const [updated] = await db
      .update(memories)
      .set({
        content,
        embedding,
        category: category ?? existing.category,
        project: project ?? existing.project,
      })
      .where(eq(memories.id, memoryId))
      .returning({
        id: memories.id,
        content: memories.content,
        category: memories.category,
        scope: memories.scope,
        project: memories.project,
      });

    const duration = Math.round(performance.now() - start);
    logger.info(
      { memoryId, userId, scope, duration, contentChanged: true },
      "memory content updated (no similar memories)",
    );

    return { success: true, memory: updated };
  }

  // 5. Classify relationship with OTHER memories
  const memoriesForClassification = similarMemories.map((m, idx) => ({
    index: idx,
    content: m.content,
  }));

  const classification = await classifyWithSimilarMemories(
    memoriesForClassification,
    content,
    timing,
  );

  const targetMemory =
    (classification.targetIndex !== undefined
      ? similarMemories[classification.targetIndex]
      : undefined) ?? similarMemories[0];

  // 6. Handle based on classification
  if (classification.action === "noop") {
    const duration = Math.round(performance.now() - start);
    logger.warn(
      { memoryId, userId, scope, duration, duplicateOf: targetMemory.id },
      "update rejected - content duplicates another memory",
    );
    return {
      success: false,
      error: "Updated content duplicates another memory",
    };
  }

  if (classification.action === "update") {
    // This update supersedes ANOTHER memory
    await db.transaction(async (tx) => {
      await tx
        .update(memories)
        .set({
          content,
          embedding,
          category: category ?? existing.category,
          project: project ?? existing.project,
        })
        .where(eq(memories.id, memoryId));

      await tx
        .update(memories)
        .set({ isCurrent: false })
        .where(eq(memories.id, targetMemory.id));
    });

    const duration = Math.round(performance.now() - start);
    logger.info(
      { memoryId, userId, scope, duration, superseded: targetMemory.id },
      "memory updated and superseded another",
    );

    return { success: true, superseded: targetMemory.id };
  }

  // extend or similar - update current + create relation
  const relationType =
    classification.action === "extend" ? "extends" : "similar";

  await db.transaction(async (tx) => {
    await tx
      .update(memories)
      .set({
        content,
        embedding,
        category: category ?? existing.category,
        project: project ?? existing.project,
      })
      .where(eq(memories.id, memoryId));

    await tx.insert(memoryRelations).values({
      userId,
      workspaceId,
      vaultId: null,
      scope,
      sourceId: memoryId,
      targetId: targetMemory.id,
      relationType,
      strength: 1 - targetMemory.distance,
    });
  });

  const duration = Math.round(performance.now() - start);
  logger.info(
    {
      memoryId,
      userId,
      scope,
      duration,
      relatedTo: targetMemory.id,
      relationType,
    },
    "memory updated with relation",
  );

  return { success: true, relatedTo: targetMemory.id };
}

interface ListMemoriesParams {
  userId: string;
  workspaceId: string;
  visibleUserId?: string;
  limit?: number;
  offset?: number;
  category?: MemoryCategory;
  categories?: MemoryCategory[];
  scope?: string;
  project?: string;
  projects?: string[];
  search?: string;
  sort?: "asc" | "desc";
  ingestSessionId?: string;
}

interface ListMemoriesResult {
  memories: Array<{
    id: string;
    content: string;
    category: string | null;
    scope: string | null;
    project: string | null;
    source: string;
    client: string | null;
    ingestSessionId: string | null;
    createdAt: Date;
  }>;
  total: number;
  hasMore: boolean;
}

function buildGraphLabel(content: string): string {
  const normalized = content.replace(/\s+/g, " ").trim();
  if (normalized.length <= 56) {
    return normalized;
  }

  return `${normalized.slice(0, 53).trimEnd()}...`;
}

function buildGraphPairKey(source: string, target: string): string {
  return [source, target].sort().join(":");
}

function buildGraphLinkKey(
  source: string,
  target: string,
  type: MemoryGraphLinkType,
): string {
  return `${buildGraphPairKey(source, target)}:${type}`;
}

function addGroupedDerivedLinks(
  groups: Map<string, Array<{ id: string; createdAt: Date }>>,
  type: Extract<
    MemoryGraphLinkType,
    "shared-root" | "shared-project" | "shared-category"
  >,
  links: MemoryGraphLink[],
  existingLinkKeys: Set<string>,
): number {
  let added = 0;

  for (const nodes of groups.values()) {
    if (nodes.length < 2) {
      continue;
    }

    const sortedNodes = [...nodes].sort(
      (left, right) => right.createdAt.getTime() - left.createdAt.getTime(),
    );

    for (let index = 1; index < sortedNodes.length; index += 1) {
      const source = sortedNodes[index - 1];
      const target = sortedNodes[index];
      const linkKey = buildGraphLinkKey(source.id, target.id, type);

      if (existingLinkKeys.has(linkKey)) {
        continue;
      }

      existingLinkKeys.add(linkKey);
      links.push({
        id: `${type}:${source.id}:${target.id}`,
        source: source.id,
        target: target.id,
        type,
        strength: null,
        derived: true,
      });
      added += 1;
    }
  }

  return added;
}

export async function getMemoryGraph(
  _userId: string,
  workspaceId: string,
  scope?: string,
  visibleUserId?: string,
): Promise<MemoryGraphResponse> {
  const normalizedScope = normalizeScope(scope);
  const memoryRows = await db
    .select({
      id: memories.id,
      content: memories.content,
      category: memories.category,
      scope: memories.scope,
      project: memories.project,
      rootId: memories.rootId,
      createdAt: memories.createdAt,
    })
    .from(memories)
    .where(
      and(
        eq(memories.workspaceId, workspaceId),
        isNull(memories.vaultId),
        eq(memories.memoryType, "member"),
        eq(memories.isCurrent, true),
        isNull(memories.deletedAt),
        normalizedScope
          ? eq(memories.scope, normalizedScope)
          : isNull(memories.scope),
        ...(visibleUserId ? [eq(memories.userId, visibleUserId)] : []),
      ),
    )
    .orderBy(desc(memories.createdAt));

  if (memoryRows.length === 0) {
    return {
      nodes: [],
      links: [],
      meta: {
        totalNodes: 0,
        totalLinks: 0,
        relationLinks: 0,
        derivedLinks: 0,
      },
    };
  }

  const memoryIds = memoryRows.map((memory) => memory.id);
  const memoryIdSet = new Set(memoryIds);
  const relationRows = await db
    .select({
      source: memoryRelations.sourceId,
      target: memoryRelations.targetId,
      type: memoryRelations.relationType,
      strength: memoryRelations.strength,
    })
    .from(memoryRelations)
    .where(
      or(
        inArray(memoryRelations.sourceId, memoryIds),
        inArray(memoryRelations.targetId, memoryIds),
      ),
    );

  const links: MemoryGraphLink[] = [];
  const degreeById = new Map<string, number>(memoryIds.map((id) => [id, 0]));
  const existingLinkKeys = new Set<string>();

  let realRelationLinks = 0;
  for (const relation of relationRows) {
    // Skip dangling edges where one side no longer belongs to this user's current memories.
    if (
      !memoryIdSet.has(relation.source) ||
      !memoryIdSet.has(relation.target)
    ) {
      continue;
    }

    existingLinkKeys.add(
      buildGraphLinkKey(
        relation.source,
        relation.target,
        relation.type as MemoryGraphLinkType,
      ),
    );
    links.push({
      id: `relation:${relation.source}:${relation.target}:${relation.type}`,
      source: relation.source,
      target: relation.target,
      type: relation.type as MemoryGraphLinkType,
      strength: relation.strength,
      derived: false,
    });
    degreeById.set(relation.source, (degreeById.get(relation.source) ?? 0) + 1);
    degreeById.set(relation.target, (degreeById.get(relation.target) ?? 0) + 1);
    realRelationLinks += 1;
  }

  const rootGroups = new Map<string, Array<{ id: string; createdAt: Date }>>();
  const projectGroups = new Map<
    string,
    Array<{ id: string; createdAt: Date }>
  >();
  const categoryGroups = new Map<
    string,
    Array<{ id: string; createdAt: Date }>
  >();

  for (const memory of memoryRows) {
    const nodeRef = { id: memory.id, createdAt: memory.createdAt };

    // rootId falls back to the memory's own id so the root of a version chain
    // still groups with its own versions. The result is always a UUID, so no
    // truthiness check is needed.
    const rootGroupKey = memory.rootId ?? memory.id;
    const group = rootGroups.get(rootGroupKey) ?? [];
    group.push(nodeRef);
    rootGroups.set(rootGroupKey, group);

    if (memory.project) {
      const group = projectGroups.get(memory.project) ?? [];
      group.push(nodeRef);
      projectGroups.set(memory.project, group);
    }

    if (memory.category) {
      const group = categoryGroups.get(memory.category) ?? [];
      group.push(nodeRef);
      categoryGroups.set(memory.category, group);
    }
  }

  const derivedLinks =
    addGroupedDerivedLinks(rootGroups, "shared-root", links, existingLinkKeys) +
    addGroupedDerivedLinks(
      projectGroups,
      "shared-project",
      links,
      existingLinkKeys,
    ) +
    addGroupedDerivedLinks(
      categoryGroups,
      "shared-category",
      links,
      existingLinkKeys,
    );

  for (const link of links) {
    if (!link.derived) {
      continue;
    }

    degreeById.set(link.source, (degreeById.get(link.source) ?? 0) + 1);
    degreeById.set(link.target, (degreeById.get(link.target) ?? 0) + 1);
  }

  const nodes: MemoryGraphNode[] = memoryRows.map((memory) => ({
    id: memory.id,
    label: buildGraphLabel(memory.content),
    content: memory.content,
    category: memory.category as MemoryCategory | null,
    scope: memory.scope,
    project: memory.project,
    rootId: memory.rootId,
    createdAt: memory.createdAt.toISOString(),
    degree: degreeById.get(memory.id) ?? 0,
  }));

  return {
    nodes,
    links,
    meta: {
      totalNodes: nodes.length,
      totalLinks: links.length,
      relationLinks: realRelationLinks,
      derivedLinks,
    },
  };
}

export async function listMemories(
  params: ListMemoriesParams,
): Promise<ListMemoriesResult> {
  const {
    workspaceId,
    limit = 20,
    offset = 0,
    category,
    categories,
    scope: rawScope,
    projects,
    search,
    sort = "desc",
  } = params;
  const scope = normalizeScope(rawScope);
  const rawProject = params.project;
  const project = normalizeProjectName(rawProject);
  const start = performance.now();

  const conditions = [
    eq(memories.workspaceId, workspaceId),
    isNull(memories.vaultId),
    eq(memories.memoryType, "member"),
    eq(memories.isCurrent, true),
    isNull(memories.deletedAt),
    scope ? eq(memories.scope, scope) : isNull(memories.scope),
  ];
  if (params.visibleUserId) {
    conditions.push(eq(memories.userId, params.visibleUserId));
  }

  // Multi-value category filter
  const effectiveCategories = categories ?? (category ? [category] : undefined);
  if (effectiveCategories && effectiveCategories.length > 0) {
    if (effectiveCategories.length === 1) {
      conditions.push(eq(memories.category, effectiveCategories[0]));
    } else {
      conditions.push(
        sql`${memories.category} IN (${sql.join(
          effectiveCategories.map((c) => sql`${c}`),
          sql`, `,
        )})`,
      );
    }
  }

  // Multi-value project filter (supports dashboard's reserved no-project token)
  if (projects && projects.length > 0) {
    const hasGlobal = projects.includes(NO_PROJECT_FILTER_VALUE);
    const namedProjects = projects
      .filter((p) => p !== NO_PROJECT_FILTER_VALUE)
      .map((p) => normalizeProjectName(p))
      .filter((p): p is string => p !== undefined);

    if (hasGlobal && namedProjects.length === 0) {
      conditions.push(isNull(memories.project));
    } else if (!hasGlobal && namedProjects.length > 0) {
      if (namedProjects.length === 1) {
        conditions.push(eq(memories.project, namedProjects[0]));
      } else {
        conditions.push(
          sql`${memories.project} IN (${sql.join(
            namedProjects.map((p) => sql`${p}`),
            sql`, `,
          )})`,
        );
      }
    } else if (hasGlobal && namedProjects.length > 0) {
      // No project OR specific projects
      conditions.push(
        sql`(${memories.project} IS NULL OR ${memories.project} IN (${sql.join(
          namedProjects.map((p) => sql`${p}`),
          sql`, `,
        )}))`,
      );
    }
  } else if (rawProject === NO_PROJECT_FILTER_VALUE) {
    conditions.push(isNull(memories.project));
  } else if (project) {
    const escapedProject = project
      .replace(/\\/g, "\\\\")
      .replace(/%/g, "\\%")
      .replace(/_/g, "\\_");
    conditions.push(like(memories.project, `%${escapedProject}%`));
  }

  if (params.ingestSessionId) {
    conditions.push(eq(memories.ingestSessionId, params.ingestSessionId));
  }

  if (search) {
    const escapedSearch = search
      .replace(/\\/g, "\\\\")
      .replace(/%/g, "\\%")
      .replace(/_/g, "\\_");
    conditions.push(ilike(memories.content, `%${escapedSearch}%`));
  }

  const [results, countResult] = await Promise.all([
    db
      .select({
        id: memories.id,
        content: memories.content,
        category: memories.category,
        scope: memories.scope,
        project: memories.project,
        source: memories.source,
        validFrom: memories.validFrom,
        validUntil: memories.validUntil,
        version: memories.version,
        client: memories.client,
        ingestSessionId: memories.ingestSessionId,
        createdAt: memories.createdAt,
      })
      .from(memories)
      .where(and(...conditions))
      .orderBy(
        sort === "asc" ? asc(memories.createdAt) : desc(memories.createdAt),
        sort === "asc" ? asc(memories.id) : desc(memories.id),
      )
      .limit(limit)
      .offset(offset),

    db
      .select({ count: sql<number>`count(*)::int` })
      .from(memories)
      .where(and(...conditions)),
  ]);

  const total = countResult[0]?.count ?? 0;
  const duration = Math.round(performance.now() - start);

  logger.debug(
    {
      userId: params.userId,
      limit,
      offset,
      categories: effectiveCategories,
      scope,
      projects,
      project,
      searchLength: search?.length,
      found: results.length,
      total,
      duration,
    },
    "memories listed",
  );

  return {
    memories: results,
    total,
    hasMore: offset + results.length < total,
  };
}

export async function getMemory(
  userId: string,
  memoryId: string,
  scope?: string,
  workspaceId?: string,
  visibleUserId?: string,
): Promise<Memory | null> {
  const resolvedWorkspaceId =
    workspaceId ?? (await getOrCreateDefaultWorkspace(userId));
  const normalizedScope = normalizeScope(scope);
  const [memory] = await db
    .select()
    .from(memories)
    .where(
      and(
        eq(memories.id, memoryId),
        eq(memories.workspaceId, resolvedWorkspaceId),
        isNull(memories.vaultId),
        eq(memories.memoryType, "member"),
        isNull(memories.deletedAt),
        normalizedScope
          ? eq(memories.scope, normalizedScope)
          : isNull(memories.scope),
        ...(visibleUserId ? [eq(memories.userId, visibleUserId)] : []),
      ),
    );

  if (!memory) {
    return null;
  }

  return {
    id: memory.id,
    userId: memory.userId,
    scope: memory.scope ?? undefined,
    content: memory.content,
    category: (memory.category as MemoryCategory | null) ?? undefined,
    project: memory.project ?? undefined,
    source: memory.source as MemorySource,
    isCurrent: memory.isCurrent,
    supersedesId: memory.supersedesId ?? undefined,
    rootId: memory.rootId ?? undefined,
    version: memory.version,
    deletedAt: memory.deletedAt ?? undefined,
    validFrom: memory.validFrom ?? undefined,
    validUntil: memory.validUntil ?? undefined,
    createdAt: memory.createdAt,
  };
}

export async function submitFeedback(
  userId: string,
  workspaceId: string,
  memoryId: string,
  type: FeedbackType,
  context?: string,
  scope?: string,
  visibleUserId?: string,
): Promise<MemoryFeedbackResponse> {
  const memory = await getMemory(userId, memoryId, scope, workspaceId, visibleUserId);
  if (!memory) {
    throw new Error("Memory not found");
  }

  await db.insert(memoryFeedback).values({
    memoryId,
    userId,
    type,
    context,
  });

  return { success: true };
}

export async function getMemoryProfile(
  _userId: string,
  workspaceId: string,
  project?: string,
  scope?: string,
  visibleUserId?: string,
): Promise<MemoryProfile> {
  const normalizedProject = normalizeProjectName(project);
  const normalizedScope = normalizeScope(scope);

  const staticConditions = [
    eq(memories.workspaceId, workspaceId),
    isNull(memories.vaultId),
    eq(memories.memoryType, "member"),
    eq(memories.isCurrent, true),
    isNull(memories.deletedAt),
    normalizedScope
      ? eq(memories.scope, normalizedScope)
      : isNull(memories.scope),
    sql`${memories.category} IN ('preference', 'fact')`,
    sql`${memories.createdAt} < NOW() - INTERVAL '7 days'`,
    sql`(${memories.validUntil} IS NULL OR ${memories.validUntil} > NOW())`,
  ];

  if (normalizedProject) {
    staticConditions.push(eq(memories.project, normalizedProject));
  }
  if (visibleUserId) {
    staticConditions.push(eq(memories.userId, visibleUserId));
  }

  const dynamicConditions = [
    eq(memories.workspaceId, workspaceId),
    isNull(memories.vaultId),
    eq(memories.memoryType, "member"),
    eq(memories.isCurrent, true),
    isNull(memories.deletedAt),
    normalizedScope
      ? eq(memories.scope, normalizedScope)
      : isNull(memories.scope),
    sql`${memories.createdAt} > NOW() - INTERVAL '14 days'`,
    sql`(${memories.validUntil} IS NULL OR ${memories.validUntil} > NOW())`,
  ];

  if (normalizedProject) {
    dynamicConditions.push(eq(memories.project, normalizedProject));
  }
  if (visibleUserId) {
    dynamicConditions.push(eq(memories.userId, visibleUserId));
  }

  const [staticMemories, dynamicMemories] = await Promise.all([
    db
      .select({ content: memories.content })
      .from(memories)
      .where(and(...staticConditions))
      .orderBy(asc(memories.createdAt))
      .limit(15),
    db
      .select({ content: memories.content })
      .from(memories)
      .where(and(...dynamicConditions))
      .orderBy(desc(memories.createdAt))
      .limit(10),
  ]);

  return {
    static: staticMemories.map((memory) => memory.content),
    dynamic: dynamicMemories.map((memory) => memory.content),
  };
}

export async function getMemoryHistory(
  userId: string,
  workspaceId: string,
  memoryId: string,
  scope?: string,
  visibleUserId?: string,
): Promise<MemoryHistoryResponse | null> {
  const normalizedScope = normalizeScope(scope);
  const memory = await getMemory(
    userId,
    memoryId,
    normalizedScope,
    workspaceId,
    visibleUserId,
  );
  if (!memory) {
    return null;
  }

  const rootId = memory.rootId ?? memory.id;
  const rows = await db
    .select()
    .from(memories)
    .where(
      and(
        eq(memories.workspaceId, workspaceId),
        isNull(memories.vaultId),
        eq(memories.memoryType, "member"),
        isNull(memories.deletedAt),
        normalizedScope
          ? eq(memories.scope, normalizedScope)
          : isNull(memories.scope),
        sql`(${memories.rootId} = ${rootId} OR ${memories.id} = ${rootId})`,
        ...(visibleUserId ? [eq(memories.userId, visibleUserId)] : []),
      ),
    )
    .orderBy(desc(memories.version), desc(memories.createdAt));

  const allVersions: Memory[] = rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    scope: row.scope ?? undefined,
    content: row.content,
    category: (row.category as MemoryCategory | null) ?? undefined,
    project: row.project ?? undefined,
    source: row.source as MemorySource,
    isCurrent: row.isCurrent,
    supersedesId: row.supersedesId ?? undefined,
    rootId: row.rootId ?? undefined,
    version: row.version,
    deletedAt: row.deletedAt ?? undefined,
    validFrom: row.validFrom ?? undefined,
    validUntil: row.validUntil ?? undefined,
    createdAt: row.createdAt,
  }));

  const current = allVersions.find((row) => row.isCurrent) ?? allVersions[0];

  return {
    current,
    history: allVersions.filter((row) => row.id !== current.id),
  };
}

export async function deleteMemory(
  userId: string,
  workspaceId: string,
  memoryId: string,
  scope?: string,
): Promise<boolean> {
  const start = performance.now();
  const normalizedScope = normalizeScope(scope);

  const deleted = await db.transaction(async (tx) => {
    const [deletedRow] = await tx
      .update(memories)
      .set({ deletedAt: sql`NOW()` })
      .where(
        and(
          eq(memories.id, memoryId),
          eq(memories.userId, userId),
          eq(memories.workspaceId, workspaceId),
          isNull(memories.vaultId),
          eq(memories.memoryType, "member"),
          isNull(memories.deletedAt),
          normalizedScope
            ? eq(memories.scope, normalizedScope)
            : isNull(memories.scope),
        ),
      )
      .returning({ isCurrent: memories.isCurrent });

    const wasDeleted = !!deletedRow;

    if (deletedRow?.isCurrent) {
      await decrementMemoryCount(userId, tx, workspaceId);
    }

    return wasDeleted;
  });

  const duration = Math.round(performance.now() - start);

  if (deleted) {
    logger.info(
      {
        memoryId,
        userId,
        scope: normalizedScope,
        duration,
      },
      "memory deleted",
    );
  } else {
    logger.warn(
      {
        memoryId,
        userId,
        scope: normalizedScope,
        duration,
      },
      "memory delete failed - not found",
    );
  }

  return deleted;
}

export async function deleteMemories(
  userId: string,
  workspaceId: string,
  memoryIds: string[],
  scope?: string,
): Promise<{
  deletedCount: number;
  affectedMemories: Array<{ scope: string | null; project: string | null }>;
}> {
  const start = performance.now();
  const normalizedScope = normalizeScope(scope);
  const uniqueMemoryIds = Array.from(new Set(memoryIds));

  if (uniqueMemoryIds.length === 0) {
    return { deletedCount: 0, affectedMemories: [] };
  }

  const deletedRows = await db.transaction(async (tx) => {
    const rows = await tx
      .update(memories)
      .set({ deletedAt: sql`NOW()` })
      .where(
        and(
          inArray(memories.id, uniqueMemoryIds),
          eq(memories.userId, userId),
          eq(memories.workspaceId, workspaceId),
          isNull(memories.vaultId),
          eq(memories.memoryType, "member"),
          isNull(memories.deletedAt),
          normalizedScope
            ? eq(memories.scope, normalizedScope)
            : isNull(memories.scope),
        ),
      )
      .returning({
        isCurrent: memories.isCurrent,
        scope: memories.scope,
        project: memories.project,
      });

    const currentDeletedCount = rows.filter((row) => row.isCurrent).length;
    for (let i = 0; i < currentDeletedCount; i += 1) {
      await decrementMemoryCount(userId, tx, workspaceId);
    }

    return rows;
  });

  const duration = Math.round(performance.now() - start);

  logger.info(
    {
      requestedCount: uniqueMemoryIds.length,
      deletedCount: deletedRows.length,
      userId,
      scope: normalizedScope,
      duration,
    },
    "memories bulk deleted",
  );

  return {
    deletedCount: deletedRows.length,
    affectedMemories: deletedRows.map((row) => ({
      scope: row.scope,
      project: row.project,
    })),
  };
}
