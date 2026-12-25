import type { MemoryCategory } from "@memcontext/types";
import { db, memorySources, memoryEvidence, memoryRelations, memories, type MemorySourceRow, memorySourceChunks } from "../db/index.js";
import { eq, and, inArray, sql, or, isNull, lt, asc } from "drizzle-orm";
import { requireWorkspaceMember } from "./workspace.js";
import { resolveVaultForWorkspace, checkContextDocumentLimit } from "./subscription.js";
import { normalizeScope, normalizeProjectName } from "../utils/index.js";
import { scrapeUrlWithExa } from "./exa.js";
import { extractDocumentWithOcr } from "./ocr.js";
import { generateEmbeddings } from "../lib/openrouter.js";
import { generateEmbedding, extractAtomicMemories } from "./embedding.js";
import { lookahead } from "../utils/lookahead.js";
import { prepareDocumentMemories, saveExtractedDocumentMemory } from "./memory.js";
import { logger } from "../lib/logger.js";
import { startAdaptivePoll } from "../utils/adaptive-poll.js";
import { type DocumentSourceType, normalizeText, NO_PROJECT_FILTER_VALUE, hashContent, toContextVaultDocument, estimateTokens, mergeChunkMetadata } from "./context-vault-shared.js";
import { mergeSemanticBlocks, parseBlocks, chunkBlock, buildContextualContent } from "./context-vault-chunking.js";

const CONTEXT_VAULT_PARSER_VERSION = "context-vault-v1";
const CONTEXT_VAULT_CHUNKER_VERSION = "structure-v2";
const CONTEXT_VAULT_EXTRACTOR_VERSION = "atomic-v1";
const MAX_DOCUMENT_CHARS = 250_000;
const CONTEXT_VAULT_POLL_INTERVAL_MS = 2500;
const CHUNK_EMBEDDING_BATCH = 32;
/** Chunks whose facts are extracted ahead of the one being saved. */
const EXTRACTION_LOOKAHEAD = 4;

// Context Vault document processing can legitimately run for several minutes,
// so stale-lock recovery should stay conservative to avoid reclaiming active
// jobs mid-flight.
const CONTEXT_VAULT_STALE_AFTER_MS = 20 * 60 * 1000;
const CONTEXT_VAULT_MAX_ATTEMPTS = 3;

const CONTEXT_VAULT_DOC_TYPES = [
  "pdf",
  "markdown",
  "text",
  "docx",
  "html",
  "url",
  "csv",
  "png",
  "jpg",
  "jpeg",
  "webp",
  "tiff",
] as const;

interface IngestDocumentParams {
  userId: string;
  workspaceId: string;
  vaultId?: string;
  title: string;
  content?: string;
  sourceType: DocumentSourceType;
  scope?: string;
  project?: string;
  mimeType?: string;
  originalFilename?: string;
  uri?: string;
  storageKey?: string;
  publicUrl?: string | null;
  metadata?: Record<string, unknown>;
  category?: MemoryCategory;
  priorityPageLimit?: number;
}

type ContextVaultPayload =
  | {
      ingestionKind: "content";
      content: string;
      contentLength: number;
      uri?: string | null;
      publicUrl?: string | null;
      [key: string]: unknown;
    }
  | {
      ingestionKind: "exa-url";
      uri: string;
      crawlSubpages: boolean;
      subpageTarget?: string[];
      priorityPageLimit?: number;
      publicUrl?: string | null;
      [key: string]: unknown;
    }
  | {
      ingestionKind: "stored-file";
      publicUrl: string;
      storageKey?: string;
      content?: string;
      contentLength?: number;
      [key: string]: unknown;
    };

interface CreateDocumentJobParams extends IngestDocumentParams {
  crawlSubpages?: boolean;
  subpageTarget?: string[];
}

interface PersistedDocumentChunk {
  id: string;
  content: string;
  metadata: unknown;
}

class ContextVaultCancelledError extends Error {
  constructor() {
    super("Document processing was cancelled");
  }
}
const CONTEXT_VAULT_PROCESSOR_CONCURRENCY = 2;

let contextVaultProcessorStarted = false;

let contextVaultProcessorActiveCount = 0;

function buildQueuedPayload(
  params: CreateDocumentJobParams,
): ContextVaultPayload {
  const metadata = params.metadata ?? {};

  if (params.content) {
    const normalizedContent = normalizeText(params.content);
    if (normalizedContent.length > MAX_DOCUMENT_CHARS) {
      throw new Error("Document content is too large for JSON ingestion");
    }
    return {
      ingestionKind: "content",
      content: normalizedContent,
      contentLength: normalizedContent.length,
      uri: params.uri ?? null,
      publicUrl: params.publicUrl ?? null,
      ...metadata,
    };
  }

  if (params.sourceType === "url" && params.uri) {
    return {
      ingestionKind: "exa-url",
      uri: params.uri,
      crawlSubpages: params.crawlSubpages ?? true,
      subpageTarget: params.subpageTarget,
      priorityPageLimit: params.priorityPageLimit,
      publicUrl: params.publicUrl ?? params.uri,
      ...metadata,
    };
  }

  if (params.publicUrl) {
    return {
      ingestionKind: "stored-file",
      publicUrl: params.publicUrl,
      storageKey: params.storageKey,
      ...metadata,
    };
  }

  throw new Error("Document content, URL, or stored file URL is required");
}

function getChunkExtractionCompleted(metadata: unknown) {
  return (
    typeof metadata === "object" &&
    metadata !== null &&
    "extractionStatus" in metadata &&
    metadata.extractionStatus === "completed"
  );
}

function getExtractionLimitPerChunk(payload: ContextVaultPayload) {
  if (
    payload.ingestionKind === "exa-url" &&
    payload.scraper === "exa" &&
    payload.crawlMode === "docs-priority"
  ) {
    return 3;
  }

  return 6;
}

function getRetryDelayMs(attempts: number) {
  return Math.min(60_000, 10_000 * 2 ** Math.max(0, attempts - 1));
}

function isRetryableContextVaultError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return ![
    "Document content is too large",
    "Document content, URL, or stored file URL is required",
    "Unsupported context vault payload",
    "Document processing was cancelled",
  ].some((nonRetryable) => message.includes(nonRetryable));
}

async function updateContextVaultProgress(
  sourceId: string,
  updates: {
    processingPhase?: string | null;
    totalChunks?: number;
    processedChunks?: number;
    chunkCount?: number;
    extractedCount?: number;
  },
) {
  await db
    .update(memorySources)
    .set({
      ...updates,
      heartbeatAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(memorySources.id, sourceId));
}

async function softDeleteExclusiveDocumentMemoriesForSource(params: {
  sourceId: string;
  workspaceId: string;
}) {
  const evidenceRows = await db
    .select({ memoryId: memoryEvidence.memoryId })
    .from(memoryEvidence)
    .innerJoin(memorySources, eq(memoryEvidence.sourceId, memorySources.id))
    .where(
      and(
        eq(memoryEvidence.sourceId, params.sourceId),
        eq(memorySources.workspaceId, params.workspaceId),
      ),
    );
  const memoryIds = Array.from(
    new Set(evidenceRows.map((row) => row.memoryId)),
  );

  if (memoryIds.length === 0) {
    return 0;
  }

  const sharedRows = await db
    .select({ memoryId: memoryEvidence.memoryId })
    .from(memoryEvidence)
    .innerJoin(memorySources, eq(memoryEvidence.sourceId, memorySources.id))
    .where(
      and(
        inArray(memoryEvidence.memoryId, memoryIds),
        eq(memorySources.workspaceId, params.workspaceId),
        sql`${memoryEvidence.sourceId} <> ${params.sourceId}`,
      ),
    );
  const sharedMemoryIds = new Set(sharedRows.map((row) => row.memoryId));
  const exclusiveMemoryIds = memoryIds.filter(
    (memoryId) => !sharedMemoryIds.has(memoryId),
  );

  if (exclusiveMemoryIds.length === 0) {
    return 0;
  }

  await db
    .delete(memoryRelations)
    .where(
      and(
        eq(memoryRelations.workspaceId, params.workspaceId),
        or(
          inArray(memoryRelations.sourceId, exclusiveMemoryIds),
          inArray(memoryRelations.targetId, exclusiveMemoryIds),
        ),
      ),
    );
  await db
    .update(memories)
    .set({ deletedAt: sql`NOW()` })
    .where(
      and(
        inArray(memories.id, exclusiveMemoryIds),
        eq(memories.workspaceId, params.workspaceId),
        eq(memories.memoryType, "document"),
        isNull(memories.deletedAt),
      ),
    );

  return exclusiveMemoryIds.length;
}

async function assertContextVaultNotCancelled(sourceId: string) {
  const [row] = await db
    .select({ status: memorySources.status })
    .from(memorySources)
    .where(eq(memorySources.id, sourceId))
    .limit(1);

  if (row?.status === "cancelled") {
    throw new ContextVaultCancelledError();
  }
}

export async function ingestContextVaultDocument(
  params: CreateDocumentJobParams,
) {
  const membership = await requireWorkspaceMember(
    params.userId,
    params.workspaceId,
  );
  if (membership.role === "viewer") {
    throw new Error("Viewers cannot ingest workspace documents");
  }
  const vaultId = await resolveVaultForWorkspace(
    params.workspaceId,
    params.vaultId,
  );
  const limitCheck = await checkContextDocumentLimit(params.userId, {
    workspaceId: params.workspaceId,
  });
  if (!limitCheck.allowed) {
    throw new Error(
      `Context Vault document limit exceeded. Current: ${limitCheck.current}, Limit: ${limitCheck.limit}. Upgrade your plan to ingest more documents.`,
    );
  }

  const scope = normalizeScope(params.scope);
  const noProject = params.project === NO_PROJECT_FILTER_VALUE;
  const project = noProject ? undefined : normalizeProjectName(params.project);
  const payload = buildQueuedPayload(params);
  const contentHash =
    payload.ingestionKind === "content"
      ? hashContent(payload.content)
      : undefined;
  const [source] = await db
    .insert(memorySources)
    .values({
      userId: params.userId,
      workspaceId: params.workspaceId,
      vaultId,
      scope,
      project,
      category: params.category,
      source: "api",
      sourceType: params.sourceType,
      status: "pending",
      title: params.title,
      originalFilename: params.originalFilename,
      mimeType: params.mimeType,
      storageKey: params.storageKey,
      contentHash,
      parserVersion: CONTEXT_VAULT_PARSER_VERSION,
      chunkerVersion: CONTEXT_VAULT_CHUNKER_VERSION,
      extractorVersion: CONTEXT_VAULT_EXTRACTOR_VERSION,
      payload,
      processingPhase: "queued",
      totalChunks: 0,
      processedChunks: 0,
      heartbeatAt: new Date(),
      updatedAt: new Date(),
    })
    .returning();

  if (!source) {
    throw new Error("Failed to create document processing job");
  }

  kickContextVaultProcessor();

  return {
    document: toContextVaultDocument(source),
    chunkCount: 0,
    extractedCount: 0,
    status: "accepted",
    message: "Document accepted for background processing.",
  };
}

async function resolveContextVaultContent(source: MemorySourceRow) {
  const payload = source.payload as ContextVaultPayload;

  if (payload.ingestionKind === "content") {
    return {
      content: payload.content,
      publicUrl: payload.publicUrl ?? null,
      metadata: payload,
    };
  }

  if (payload.ingestionKind === "exa-url") {
    const scraped = await scrapeUrlWithExa({
      url: payload.uri,
      crawlSubpages: payload.crawlSubpages,
      subpageTarget: payload.subpageTarget,
      priorityPageLimit: payload.priorityPageLimit,
    });

    return {
      content: scraped.content,
      publicUrl: scraped.resolvedUrl,
      metadata: {
        ...payload,
        scraper: "exa",
        exaRequestId: scraped.requestId,
        crawlMode: scraped.crawlMode,
        pageCount: scraped.pageCount,
        discoveredPageCount: scraped.discoveredPageCount,
        selectedPageCount: scraped.selectedPageCount,
        failedPageCount: scraped.failedPageCount,
        selectedPages: scraped.selectedPages,
        statuses: scraped.statuses,
      },
    };
  }

  if (payload.ingestionKind === "stored-file") {
    if (payload.content) {
      return {
        content: normalizeText(payload.content),
        publicUrl: payload.publicUrl,
        metadata: payload,
      };
    }

    const result = await extractDocumentWithOcr({
      mimeType: source.mimeType ?? "application/octet-stream",
      publicUrl: payload.publicUrl,
    });

    return {
      content: result.markdown,
      publicUrl: payload.publicUrl,
      metadata: {
        ...payload,
        ocrProvider: "mistral",
      },
    };
  }

  throw new Error("Unsupported context vault payload");
}

async function processContextVaultSource(source: MemorySourceRow) {
  try {
    if (!source.workspaceId) {
      throw new Error("Workspace document source is missing workspace ID");
    }

    await updateContextVaultProgress(source.id, {
      processingPhase: "resolving_source",
    });
    await assertContextVaultNotCancelled(source.id);
    const resolved = await resolveContextVaultContent(source);
    await assertContextVaultNotCancelled(source.id);

    const normalizedContent = normalizeText(resolved.content);
    if (normalizedContent.length > MAX_DOCUMENT_CHARS) {
      throw new Error("Document content is too large for JSON ingestion");
    }

    const title = source.title ?? "Untitled document";
    const sourceType = source.sourceType as DocumentSourceType;
    const scope = source.scope ?? undefined;
    const project = source.project ?? undefined;
    const extractionLimitPerChunk = getExtractionLimitPerChunk(
      resolved.metadata as ContextVaultPayload,
    );
    const normalizedContentHash = hashContent(normalizedContent);
    const contentChanged =
      !!source.contentHash && source.contentHash !== normalizedContentHash;
    const chunkerChanged =
      source.chunkerVersion !== CONTEXT_VAULT_CHUNKER_VERSION;

    if (contentChanged || chunkerChanged) {
      await softDeleteExclusiveDocumentMemoriesForSource({
        sourceId: source.id,
        workspaceId: source.workspaceId,
      });
      await db
        .delete(memorySourceChunks)
        .where(eq(memorySourceChunks.sourceId, source.id));
    }

    await db
      .update(memorySources)
      .set({
        contentHash: normalizedContentHash,
        payload: {
          ...resolved.metadata,
          contentLength: normalizedContent.length,
          publicUrl: resolved.publicUrl,
        },
        processingPhase: "chunking",
        chunkerVersion: CONTEXT_VAULT_CHUNKER_VERSION,
        extractorVersion: CONTEXT_VAULT_EXTRACTOR_VERSION,
        heartbeatAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(memorySources.id, source.id));

    const blockChunks = mergeSemanticBlocks(
      parseBlocks(normalizedContent, sourceType),
    ).flatMap(chunkBlock);
    await updateContextVaultProgress(source.id, {
      processingPhase: "embedding_chunks",
      totalChunks: blockChunks.length,
      processedChunks: 0,
    });

    const persistedChunks: PersistedDocumentChunk[] = [];

    // Chunks kept from an earlier run (same index and text) are reused; the rest are embedded in batches up front
    // (one request per batch instead of one per chunk).
    const existingRows = await db
      .select({
        id: memorySourceChunks.id,
        chunkIndex: memorySourceChunks.chunkIndex,
        content: memorySourceChunks.content,
        contentHash: memorySourceChunks.contentHash,
        metadata: memorySourceChunks.metadata,
      })
      .from(memorySourceChunks)
      .where(eq(memorySourceChunks.sourceId, source.id));
    const existingByIndex = new Map(existingRows.map(({ chunkIndex, ...row }) => [chunkIndex, row]));
    const toEmbed = blockChunks
      .map((chunk, index) => ({ index, text: buildContextualContent(title, chunk), hash: hashContent(chunk.text) }))
      .filter((c) => existingByIndex.get(c.index)?.contentHash !== c.hash);
    // Embedded one batch at a time as the loop reaches it: chunks of earlier batches are already persisted (and
    // reused on retry) if a later batch fails.
    const embeddingByIndex = new Map<number, number[]>();
    let nextToEmbed = 0;
    const embeddingFor = async (index: number): Promise<number[] | undefined> => {
      while (!embeddingByIndex.has(index) && nextToEmbed < toEmbed.length) {
        const batch = toEmbed.slice(nextToEmbed, nextToEmbed + CHUNK_EMBEDDING_BATCH);
        nextToEmbed += batch.length;
        const vectors = await generateEmbeddings(batch.map((c) => c.text));
        batch.forEach((c, i) => embeddingByIndex.set(c.index, vectors[i]));
      }
      return embeddingByIndex.get(index);
    };

    for (const [index, chunk] of blockChunks.entries()) {
      await assertContextVaultNotCancelled(source.id);
      const contextualContent = buildContextualContent(title, chunk);
      const chunkHash = hashContent(chunk.text);
      const existingChunk = existingByIndex.get(index);

      if (existingChunk?.contentHash === chunkHash) {
        persistedChunks.push(existingChunk);
        await updateContextVaultProgress(source.id, {
          chunkCount: persistedChunks.length,
          processedChunks: persistedChunks.length,
        });
        continue;
      }

      if (existingChunk) {
        await db
          .delete(memorySourceChunks)
          .where(eq(memorySourceChunks.id, existingChunk.id));
      }

      const embedding = (await embeddingFor(index)) ?? (await generateEmbedding(contextualContent));
      await assertContextVaultNotCancelled(source.id);
      const [persistedChunk] = await db
        .insert(memorySourceChunks)
        .values({
          sourceId: source.id,
          userId: source.userId,
          workspaceId: source.workspaceId,
          vaultId: source.vaultId,
          scope,
          project,
          chunkIndex: index,
          parentIndex: blockChunks.findIndex(
            (candidate) => candidate.sectionPath === chunk.sectionPath,
          ),
          content: chunk.text,
          contextualContent,
          embedding,
          tokenCount: estimateTokens(chunk.text),
          contentHash: chunkHash,
          sectionPath: chunk.sectionPath,
          startOffset: chunk.startOffset,
          endOffset: chunk.endOffset,
          metadata: {},
        })
        .returning();
      if (!persistedChunk) {
        throw new Error("Failed to persist document chunk");
      }
      persistedChunks.push(persistedChunk);
      await updateContextVaultProgress(source.id, {
        chunkCount: persistedChunks.length,
        processedChunks: persistedChunks.length,
      });
    }

    await assertContextVaultNotCancelled(source.id);
    await updateContextVaultProgress(source.id, {
      processingPhase: "extracting_memories",
      totalChunks: blockChunks.length,
      processedChunks: persistedChunks.length,
    });

    let extractedCount = 0;

    // The next chunks are extracted while this one's facts are saved; saving stays in document order.
    const extractFacts = lookahead(persistedChunks, EXTRACTION_LOOKAHEAD, async (chunk, index) => {
      if (getChunkExtractionCompleted(chunk.metadata)) return [];
      const parsedChunk = blockChunks[index];
      const extractionInput = parsedChunk ? buildContextualContent(title, parsedChunk) : chunk.content;
      return (await extractAtomicMemories(extractionInput)).slice(0, extractionLimitPerChunk).filter(Boolean);
    });

    for (const [index, chunk] of persistedChunks.entries()) {
      await assertContextVaultNotCancelled(source.id);
      if (getChunkExtractionCompleted(chunk.metadata)) {
        const [{ count = 0 } = { count: 0 }] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(memoryEvidence)
          .where(eq(memoryEvidence.chunkId, chunk.id));
        extractedCount += count;
        await updateContextVaultProgress(source.id, { extractedCount });
        continue;
      }

      const extractedCandidates = await extractFacts(index);
      const prepare = prepareDocumentMemories(source.userId, extractedCandidates);

      for (const [factIndex, fact] of extractedCandidates.entries()) {
        await assertContextVaultNotCancelled(source.id);
        const saveResult = await saveExtractedDocumentMemory({
          userId: source.userId,
          workspaceId: source.workspaceId,
          vaultId: source.vaultId ?? undefined,
          content: fact,
          category: (source.category as MemoryCategory | null) ?? "fact",
          scope,
          project,
          prepared: prepare(factIndex),
        });
        await assertContextVaultNotCancelled(source.id);
        const memoryId = saveResult.id ?? saveResult.existingId;
        if (memoryId) {
          await db
            .insert(memoryEvidence)
            .values({
              memoryId,
              sourceId: source.id,
              chunkId: chunk.id,
              userId: source.userId,
              workspaceId: source.workspaceId,
              vaultId: source.vaultId,
              scope,
              quote: chunk.content.slice(0, 1000),
              confidence: 0.7,
              metadata: { extraction: "chunk-level" },
            })
            .onConflictDoNothing();
        }
      }

      const [{ count: chunkExtractedCount = 0 } = { count: 0 }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(memoryEvidence)
        .where(eq(memoryEvidence.chunkId, chunk.id));
      extractedCount += chunkExtractedCount;
      const completedMetadata = mergeChunkMetadata(chunk.metadata, {
        extractionStatus: "completed",
        extractedCount: chunkExtractedCount,
        extractedAt: new Date().toISOString(),
      });
      await db
        .update(memorySourceChunks)
        .set({ metadata: completedMetadata })
        .where(eq(memorySourceChunks.id, chunk.id));
      chunk.metadata = completedMetadata;
      await updateContextVaultProgress(source.id, { extractedCount });
    }

    const [updatedSource] = await db
      .update(memorySources)
      .set({
        status: "completed",
        chunkCount: persistedChunks.length,
        extractedCount,
        totalChunks: blockChunks.length,
        processedChunks: persistedChunks.length,
        processingPhase: "completed",
        completedAt: new Date(),
        updatedAt: new Date(),
        error: null,
        lockedAt: null,
        heartbeatAt: new Date(),
        nextRunAt: null,
      })
      .where(eq(memorySources.id, source.id))
      .returning();

    if (!updatedSource) {
      throw new Error("Failed to complete document processing job");
    }

    return {
      document: updatedSource,
      chunkCount: persistedChunks.length,
      extractedCount,
    };
  } catch (error) {
    if (error instanceof ContextVaultCancelledError) {
      return;
    }
    throw error;
  }
}

async function claimNextContextVaultSource() {
  const staleBefore = new Date(Date.now() - CONTEXT_VAULT_STALE_AFTER_MS);
  const now = new Date();
  const [candidate] = await db
    .select({ id: memorySources.id })
    .from(memorySources)
    .where(
      and(
        sql`${memorySources.workspaceId} IS NOT NULL`,
        // Personal long-content and transcript jobs (no vault) belong to the memory processor.
        sql`${memorySources.vaultId} IS NOT NULL`,
        inArray(memorySources.sourceType, [...CONTEXT_VAULT_DOC_TYPES]),
        or(
          eq(memorySources.status, "pending"),
          and(
            eq(memorySources.status, "retrying"),
            or(
              isNull(memorySources.nextRunAt),
              sql`${memorySources.nextRunAt} <= ${now}`,
            ),
          ),
          and(
            eq(memorySources.status, "processing"),
            or(
              lt(memorySources.heartbeatAt, staleBefore),
              and(
                isNull(memorySources.heartbeatAt),
                lt(memorySources.updatedAt, staleBefore),
              ),
            ),
          ),
        ),
      ),
    )
    .orderBy(asc(memorySources.createdAt))
    .limit(1);

  if (!candidate) return null;

  const [claimed] = await db
    .update(memorySources)
    .set({
      status: "processing",
      attempts: sql`${memorySources.attempts} + 1`,
      lockedAt: now,
      heartbeatAt: now,
      startedAt: now,
      updatedAt: now,
      error: null,
    })
    .where(
      and(
        eq(memorySources.id, candidate.id),
        or(
          eq(memorySources.status, "pending"),
          eq(memorySources.status, "retrying"),
          and(
            eq(memorySources.status, "processing"),
            or(
              lt(memorySources.heartbeatAt, staleBefore),
              and(
                isNull(memorySources.heartbeatAt),
                lt(memorySources.updatedAt, staleBefore),
              ),
            ),
          ),
        ),
      ),
    )
    .returning();

  return claimed ?? null;
}

async function markContextVaultFailure(
  source: MemorySourceRow,
  error: unknown,
) {
  const attempts = source.attempts;
  const retryable =
    attempts < CONTEXT_VAULT_MAX_ATTEMPTS &&
    isRetryableContextVaultError(error);
  const message = error instanceof Error ? error.message : String(error);
  const nextRunAt = retryable
    ? new Date(Date.now() + getRetryDelayMs(attempts))
    : null;

  await db
    .update(memorySources)
    .set({
      status: retryable ? "retrying" : "failed",
      error: message,
      lockedAt: null,
      heartbeatAt: null,
      nextRunAt,
      completedAt: retryable ? null : new Date(),
      updatedAt: new Date(),
    })
    .where(eq(memorySources.id, source.id));

  logger.warn(
    {
      memorySourceId: source.id,
      workspaceId: source.workspaceId,
      attempts,
      retryable,
      nextRunAt,
      errorMessage: message,
    },
    "context vault document processing failed",
  );
}

async function runContextVaultProcessorWorker(): Promise<number> {
  contextVaultProcessorActiveCount += 1;
  let processed = 0;
  try {
    while (true) {
      const source = await claimNextContextVaultSource();
      if (!source) break;
      processed++;

      try {
        await processContextVaultSource(source);
      } catch (error) {
        await markContextVaultFailure(source, error);
      }
    }
  } finally {
    contextVaultProcessorActiveCount -= 1;
  }
  return processed;
}

/** True when it found work (or all workers are busy). */
async function drainPendingContextVaultSources(): Promise<boolean> {
  const availableSlots =
    CONTEXT_VAULT_PROCESSOR_CONCURRENCY - contextVaultProcessorActiveCount;
  if (availableSlots <= 0) return true;

  const processed = await Promise.all(
    Array.from({ length: availableSlots }, () =>
      runContextVaultProcessorWorker(),
    ),
  );
  return processed.some((n) => n > 0);
}

function scheduleDrainContextVaultSources() {
  void drainPendingContextVaultSources().catch((error) => {
    logger.error(
      { errorMessage: error instanceof Error ? error.message : String(error) },
      "context vault processor loop failed",
    );
  });
}

function kickContextVaultProcessor() {
  if (contextVaultProcessorStarted) {
    scheduleDrainContextVaultSources();
  }
}

export function startContextVaultProcessor() {
  if (contextVaultProcessorStarted) return;

  contextVaultProcessorStarted = true;
  // A worker can spend minutes on one document: the poll only waits briefly, so free slots keep being checked.
  startAdaptivePoll(
    "context-vault",
    async () => {
      const drain = drainPendingContextVaultSources().catch((error: unknown) => {
        logger.error({ errorMessage: error instanceof Error ? error.message : String(error) }, "context vault processor loop failed");
        return false;
      });
      return Promise.race([drain, new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 500).unref())]);
    },
    CONTEXT_VAULT_POLL_INTERVAL_MS,
    30_000,
  );
}
