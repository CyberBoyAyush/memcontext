import type { MemoryCategory, FeedbackType, MemoryFeedbackResponse } from "@memcontext/types";
import type { TimingContext } from "../utils/timing.js";
import { redactSecrets } from "../lib/redact.js";
import { normalizeScope, normalizeProjectName } from "../utils/index.js";
import { db, memories, memoryRelations, memoryFeedback } from "../db/index.js";
import { and, eq, isNull, sql, inArray } from "drizzle-orm";
import { logger } from "../lib/logger.js";
import { generateEmbedding, expandMemory } from "./embedding.js";
import { classifyWithSimilarMemories } from "./relation.js";
import { decrementMemoryCount } from "./subscription.js";
import { findSimilarMemories } from "./memory-search.js";
import { getMemory } from "./memory-read.js";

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
  const originalEmbedding = generateEmbedding(content, timing);
  originalEmbedding.catch(() => undefined);
  const expandResult = await expandMemory(content, timing);
  const expandedContent = expandResult.expandedContent;
  const embedding = await (expandedContent === content ? originalEmbedding : generateEmbedding(expandedContent, timing));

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
