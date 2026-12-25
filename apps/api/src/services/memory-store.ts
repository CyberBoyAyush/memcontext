import { lookahead } from "../utils/lookahead.js";
import type { MemoryCategory } from "@memcontext/types";
import { normalizeScope, normalizeProjectName } from "../utils/index.js";
import { type GateVerdict, GATE_QUESTIONS, verdictFrom, GATE_SKIP_MESSAGE } from "../lib/memory-gate.js";
import { expandMemory, generateEmbedding } from "./embedding.js";
import { redactSecrets, isOnlySecret } from "../lib/redact.js";
import { withTiming } from "../utils/timing.js";
import { precheckMemory } from "../lib/openrouter.js";
import { logger } from "../lib/logger.js";
import { isValidDay } from "../lib/memory-context.js";
import { db, memories, memoryRelations } from "../db/index.js";
import { checkMemoryLimit, incrementMemoryCount } from "./subscription.js";
import { type SimilarMemoryForClassification, classifyWithSimilarMemories } from "./relation.js";
import { eq, and, isNull } from "drizzle-orm";
import { SAVE_LOOKAHEAD, type SaveMemoryResult, NO_PROJECT_FILTER_VALUE, type SaveMemoryParams } from "./memory-shared.js";
import { findSimilarMemories } from "./memory-search.js";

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

/** Starts the model work for a document's facts a few at a time; pass each result to saveExtractedDocumentMemory. */
export function prepareDocumentMemories(userId: string, facts: string[]) {
  return lookahead(facts, SAVE_LOOKAHEAD, (content) => prepareAtomicMemory({ userId, content }, { memoryType: "document" }));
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
  prepared?: ReturnType<typeof prepareAtomicMemory>;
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
    params.prepared,
  );
}

interface PreparedMemory {
  content: string;
  verdict?: GateVerdict;
  expandResult: Awaited<ReturnType<typeof expandMemory>>;
  embedding: number[];
}

/** The model work of a save (check, rewrite, embedding). It reads no stored memories, so batches can run it ahead. */
export async function prepareAtomicMemory(
  params: Pick<SaveMemoryParams, "userId" | "content" | "rewrite" | "timing">,
  options: Pick<AtomicSaveOptions, "project" | "memoryType" | "gated">,
): Promise<PreparedMemory | { skipped: SaveMemoryResult }> {
  const { userId, timing } = params;
  const { project, memoryType = "member" } = options;
  // Personal memories (incl. ones extracted from transcripts) never keep secrets.
  // Context Vault document/company memories are left as written.
  let content = params.content;
  let redactedCount = 0;
  if (memoryType === "member") {
    const redacted = redactSecrets(params.content);
    if (redacted.count > 0 && isOnlySecret(redacted.text)) {
      return {
        skipped: { id: "", status: "skipped", message: "Not saved: the content was only a secret.", redacted: redacted.count },
      };
    }
    content = redacted.text;
    redactedCount = redacted.count;
  }

  // Most notes are embedded exactly as written, so that embedding is generated alongside the check; a rewritten note
  // is embedded again below. The no-op catch only avoids an unhandled rejection when the note is skipped.
  const originalEmbedding = generateEmbedding(content, timing);
  originalEmbedding.catch(() => undefined);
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
    return { skipped: { id: "", status: "skipped", message: GATE_SKIP_MESSAGE, redacted: redactedCount } };
  }
  const expandResult = await expandMemory(content, timing, { precheck: checked?.precheck ?? null, rewrite: params.rewrite });
  const { expandedContent } = expandResult;
  const embedding = await (expandedContent === content ? originalEmbedding : generateEmbedding(expandedContent, timing));
  return { content, verdict, expandResult, embedding };
}

export async function saveAtomicMemory(
  params: SaveMemoryParams,
  options: AtomicSaveOptions,
  preparing = prepareAtomicMemory(params, options),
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
  const userValidUntil = validUntil ? new Date(validUntil) : undefined;
  // Facts from older conversations are valid from the day they were said, not the import time.
  const sourceDay = params.sourceDate?.slice(0, 10);
  const validFromDate =
    sourceDay && isValidDay(sourceDay) && sourceDay < dayOf(new Date())
      ? new Date(`${sourceDay}T00:00:00Z`)
      : new Date();

  const prepared = await preparing;
  if ("skipped" in prepared) return prepared.skipped;
  const { content, verdict, expandResult, embedding } = prepared;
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

const dayOf = (date: Date) => date.toISOString().slice(0, 10);
