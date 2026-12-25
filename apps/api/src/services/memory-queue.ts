import { TRANSCRIPT_MAX_MEMORIES, type TranscriptMemory } from "../lib/transcript-extraction.js";
import type { MemorySource, MemoryCategory } from "@memcontext/types";
import { normalizeScope, normalizeProjectName } from "../utils/index.js";
import { db, memorySources, type MemorySourceRow } from "../db/index.js";
import { checkMemoryLimit } from "./subscription.js";
import { logger } from "../lib/logger.js";
import { and, eq, isNull, or, lt, asc } from "drizzle-orm";
import { extractTranscriptMemories, extractAtomicMemories } from "./embedding.js";
import { lookahead } from "../utils/lookahead.js";
import { startAdaptivePoll } from "../utils/adaptive-poll.js";
import { type SaveMemoryResult, type SaveMemoryParams, SAVE_LOOKAHEAD } from "./memory-shared.js";
import { prepareAtomicMemory, saveAtomicMemory } from "./memory-store.js";

const ESTIMATED_CHARS_PER_MEMORY = 200;
const MAX_RESERVED_MEMORY_SLOTS = 25;
const MAX_TRANSCRIPT_CHUNK_SLOTS = TRANSCRIPT_MAX_MEMORIES;
const MEMORY_SOURCE_POLL_INTERVAL_MS = 1500;
const MAX_IDLE_POLL_INTERVAL_MS = 30_000;
const MEMORY_SOURCE_STALE_AFTER_MS = 60 * 60 * 1000;

let memorySourceProcessorStarted = false;

let memorySourceProcessorRunning = false;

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

export async function enqueueLongMemorySource(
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

  const memoryType = payload.memoryType === "user" ? "member" : (payload.memoryType ?? "member");
  const project = memorySource.project ?? undefined;
  const prepare = lookahead(candidateMemories, SAVE_LOOKAHEAD, ({ content }) =>
    prepareAtomicMemory({ userId: memorySource.userId, content, rewrite: payload.rewrite }, { project, memoryType }),
  );

  let processed = 0;
  for (const [index, candidate] of candidateMemories.entries()) {
    const saved = await saveAtomicMemory(
      {
        userId: memorySource.userId,
        workspaceId: memorySource.workspaceId ?? undefined,
        content: candidate.content,
        category: (memorySource.category as MemoryCategory | null) ?? candidate.category,
        scope: memorySource.scope ?? undefined,
        project,
        source: memorySource.source as MemorySource,
        client: payload.client,
        memoryType,
        validUntil: payload.validUntil ?? undefined,
        rewrite: payload.rewrite,
        vaultId: memorySource.vaultId ?? undefined,
        sourceDate: payload.mode === "transcript" ? (payload.sourceDate ?? payload.date) : undefined,
        ingestSessionId: memorySource.ingestSessionId ?? undefined,
      },
      {
        scope: memorySource.scope ?? undefined,
        project,
        workspaceId: memorySource.workspaceId ?? undefined,
        vaultId: memorySource.vaultId ?? undefined,
        memoryType,
        skipLimitCheck: index < memorySource.reservedSlots,
      },
      prepare(index),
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
