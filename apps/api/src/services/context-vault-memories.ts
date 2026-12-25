import type { MemoryCategory, FeedbackType } from "@memcontext/types";
import { requireWorkspaceMember } from "./workspace.js";
import { resolveVaultForWorkspace } from "./subscription.js";
import { saveCuratedCompanyMemory } from "./memory.js";
import { db, memories, memoryEvidence, memorySources, memoryFeedback, memorySourceChunks } from "../db/index.js";
import { and, eq, isNull, inArray, or, ilike, asc, desc, sql } from "drizzle-orm";
import { normalizeScope, normalizeProjectName } from "../utils/index.js";
import { generateEmbedding } from "./embedding.js";
import { NO_PROJECT_FILTER_VALUE, getPayloadPublicUrl, normalizeText, estimateTokens, hashContent, mergeChunkMetadata } from "./context-vault-shared.js";

interface SaveContextVaultMemoryParams {
  userId: string;
  workspaceId: string;
  vaultId?: string;
  content: string;
  category?: MemoryCategory;
  scope?: string;
  project?: string;
}

interface CorrectContextVaultMemoryParams {
  userId: string;
  workspaceId: string;
  vaultId?: string;
  memoryId: string;
  type: "wrong" | "outdated" | "incomplete";
  correctedContent: string;
  reason?: string;
  correctedChunkContent?: string;
  evidenceChunkId?: string;
}

interface DeleteContextVaultMemoryParams {
  userId: string;
  workspaceId: string;
  vaultId?: string;
  memoryId: string;
}

export async function saveContextVaultMemory(
  params: SaveContextVaultMemoryParams,
) {
  const membership = await requireWorkspaceMember(
    params.userId,
    params.workspaceId,
  );
  if (membership.role === "viewer") {
    throw new Error("Viewers cannot add company facts");
  }
  const vaultId = await resolveVaultForWorkspace(
    params.workspaceId,
    params.vaultId,
  );

  const result = await saveCuratedCompanyMemory({
    userId: params.userId,
    workspaceId: params.workspaceId,
    vaultId,
    content: params.content,
    category: params.category ?? "fact",
    scope: params.scope,
    project: params.project,
    source: "api",
  });

  if (result.status === "limit_exceeded") {
    throw new Error("Company fact limit reached");
  }
  if (!result.id) {
    throw new Error("Memory not found");
  }

  const [memory] = await db
    .select({
      id: memories.id,
      content: memories.content,
      category: memories.category,
      scope: memories.scope,
      project: memories.project,
      memoryType: memories.memoryType,
      createdAt: memories.createdAt,
    })
    .from(memories)
    .where(
      and(
        eq(memories.id, result.id),
        eq(memories.workspaceId, params.workspaceId),
        eq(memories.vaultId, vaultId),
        eq(memories.memoryType, "company"),
        eq(memories.isCurrent, true),
        isNull(memories.deletedAt),
      ),
    )
    .limit(1);

  if (!memory) {
    throw new Error("Memory not found");
  }

  return {
    memory: {
      ...memory,
      memoryType: "company" as const,
      sourceId: null,
      sourceTitle: null,
      sourceUrl: null,
    },
  };
}

export async function deleteContextVaultMemory(
  params: DeleteContextVaultMemoryParams,
) {
  const membership = await requireWorkspaceMember(
    params.userId,
    params.workspaceId,
  );
  if (membership.role === "viewer") {
    throw new Error("Viewers cannot delete company facts");
  }
  const vaultId = await resolveVaultForWorkspace(
    params.workspaceId,
    params.vaultId,
  );

  const [deletedMemory] = await db
    .update(memories)
    .set({ deletedAt: new Date() })
    .where(
      and(
        eq(memories.id, params.memoryId),
        eq(memories.workspaceId, params.workspaceId),
        eq(memories.vaultId, vaultId),
        eq(memories.memoryType, "company"),
        eq(memories.isCurrent, true),
        isNull(memories.deletedAt),
      ),
    )
    .returning({ id: memories.id });

  if (!deletedMemory) {
    throw new Error("Memory not found");
  }

  return { success: true, memoryId: deletedMemory.id };
}

interface ListContextVaultMemoriesParams {
  userId: string;
  workspaceId: string;
  vaultId?: string;
  scope?: string;
  project?: string;
  projects?: string[];
  search?: string;
  limit?: number;
  offset?: number;
  sort?: "asc" | "desc";
}

export async function listContextVaultMemories(
  params: ListContextVaultMemoriesParams,
) {
  await requireWorkspaceMember(params.userId, params.workspaceId);
  const vaultId = await resolveVaultForWorkspace(
    params.workspaceId,
    params.vaultId,
  );

  const scope = normalizeScope(params.scope);
  const limit = Math.min(Math.max(params.limit ?? 25, 1), 100);
  const offset = Math.max(params.offset ?? 0, 0);
  const search = params.search?.trim();
  const sort = params.sort ?? "desc";

  // Support both a single `project` and a multi-value `projects[]` filter.
  const rawProjects =
    params.projects && params.projects.length > 0
      ? params.projects
      : params.project
        ? [params.project]
        : [];
  const includeNoProject = rawProjects.includes(NO_PROJECT_FILTER_VALUE);
  const namedProjects = rawProjects
    .filter((value) => value !== NO_PROJECT_FILTER_VALUE)
    .map((value) => normalizeProjectName(value))
    .filter((value): value is string => !!value);

  const conditions = [
    eq(memories.workspaceId, params.workspaceId),
    eq(memories.vaultId, vaultId),
    inArray(memories.memoryType, ["document", "company"]),
    eq(memories.isCurrent, true),
    isNull(memories.deletedAt),
  ];
  if (scope) conditions.push(eq(memories.scope, scope));

  if (includeNoProject && namedProjects.length === 0) {
    conditions.push(isNull(memories.project));
  } else if (!includeNoProject && namedProjects.length > 0) {
    conditions.push(inArray(memories.project, namedProjects));
  } else if (includeNoProject && namedProjects.length > 0) {
    conditions.push(
      or(isNull(memories.project), inArray(memories.project, namedProjects))!,
    );
  }

  if (search) {
    const escaped = search
      .replace(/\\/g, "\\\\")
      .replace(/%/g, "\\%")
      .replace(/_/g, "\\_");
    conditions.push(ilike(memories.content, `%${escaped}%`));
  }

  const [rows, countRows] = await Promise.all([
    db
      .select({
        id: memories.id,
        content: memories.content,
        category: memories.category,
        scope: memories.scope,
        project: memories.project,
        memoryType: memories.memoryType,
        createdAt: memories.createdAt,
      })
      .from(memories)
      .where(and(...conditions))
      .orderBy(
        sort === "asc"
          ? asc(memories.createdAt)
          : desc(memories.createdAt),
        sort === "asc" ? asc(memories.id) : desc(memories.id),
      )
      .limit(limit)
      .offset(offset),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(memories)
      .where(and(...conditions)),
  ]);

  const total = countRows[0]?.count ?? 0;
  const sourceByMemory = await getMemorySourceMap(rows.map((row) => row.id));

  return {
    memories: rows.map((row) => {
      const source = sourceByMemory.get(row.id);
      return {
        ...row,
        sourceId: source?.sourceId ?? null,
        sourceTitle: source?.title ?? null,
        sourceUrl: source?.publicUrl ?? null,
      };
    }),
    total,
    hasMore: offset + rows.length < total,
  };
}

interface MemorySourceInfo {
  sourceId: string;
  title: string | null;
  publicUrl: string | null;
}

/**
 * Maps memory IDs to the document (memory source) they were extracted from,
 * via the `memory_evidence` table. A memory may have several evidence rows;
 * we keep the first source per memory.
 */
async function getMemorySourceMap(memoryIds: string[]) {
  const map = new Map<string, MemorySourceInfo>();
  if (memoryIds.length === 0) return map;

  const evidenceRows = await db
    .select({
      memoryId: memoryEvidence.memoryId,
      sourceId: memoryEvidence.sourceId,
      title: memorySources.title,
      payload: memorySources.payload,
    })
    .from(memoryEvidence)
    .innerJoin(memorySources, eq(memoryEvidence.sourceId, memorySources.id))
    .where(inArray(memoryEvidence.memoryId, memoryIds))
    // Deterministic: pick the earliest evidence row per memory.
    .orderBy(asc(memoryEvidence.createdAt), asc(memoryEvidence.id));

  for (const row of evidenceRows) {
    if (!map.has(row.memoryId)) {
      map.set(row.memoryId, {
        sourceId: row.sourceId,
        title: row.title,
        publicUrl: getPayloadPublicUrl(row.payload),
      });
    }
  }
  return map;
}

interface ContextVaultFeedbackParams {
  userId: string;
  workspaceId: string;
  vaultId?: string;
  memoryId: string;
  type: FeedbackType;
  context?: string;
}

/**
 * Submits feedback on a workspace (vault) memory. Authorized to any workspace
 * member; the memory must belong to this workspace's vault.
 */
export async function submitContextVaultMemoryFeedback(
  params: ContextVaultFeedbackParams,
) {
  await requireWorkspaceMember(params.userId, params.workspaceId);
  const vaultId = await resolveVaultForWorkspace(
    params.workspaceId,
    params.vaultId,
  );

  const [memory] = await db
    .select({ id: memories.id })
    .from(memories)
    .where(
      and(
        eq(memories.id, params.memoryId),
        eq(memories.workspaceId, params.workspaceId),
        eq(memories.vaultId, vaultId),
        inArray(memories.memoryType, ["document", "company"]),
        eq(memories.isCurrent, true),
        isNull(memories.deletedAt),
      ),
    )
    .limit(1);

  if (!memory) {
    throw new Error("Memory not found");
  }

  await db.insert(memoryFeedback).values({
    memoryId: params.memoryId,
    userId: params.userId,
    type: params.type,
    context: params.context,
  });

  return { success: true };
}

export async function correctContextVaultMemory(
  params: CorrectContextVaultMemoryParams,
) {
  const membership = await requireWorkspaceMember(
    params.userId,
    params.workspaceId,
  );
  if (membership.role === "viewer") {
    throw new Error("Viewers cannot correct workspace memories");
  }

  const correctedContent = normalizeText(params.correctedContent);
  if (!correctedContent) {
    throw new Error("Corrected content is required");
  }
  const vaultId = await resolveVaultForWorkspace(
    params.workspaceId,
    params.vaultId,
  );

  const [memory] = await db
    .select({
      id: memories.id,
      category: memories.category,
      scope: memories.scope,
      project: memories.project,
    })
    .from(memories)
    .where(
      and(
        eq(memories.id, params.memoryId),
        eq(memories.workspaceId, params.workspaceId),
        eq(memories.vaultId, vaultId),
        inArray(memories.memoryType, ["document", "company"]),
        eq(memories.isCurrent, true),
        isNull(memories.deletedAt),
      ),
    )
    .limit(1);

  if (!memory) {
    throw new Error("Memory not found");
  }

  const feedbackType: FeedbackType =
    params.type === "outdated" ? "outdated" : "wrong";
  const correctedEmbedding = await generateEmbedding(correctedContent);
  const correctedChunkContent = params.correctedChunkContent
    ? normalizeText(params.correctedChunkContent)
    : undefined;
  const correctedChunkEmbedding = correctedChunkContent
    ? await generateEmbedding(correctedChunkContent)
    : undefined;

  const correctionMetadata = {
    correction: true,
    type: params.type,
    reason: params.reason,
    correctedContent,
    correctedChunkContent,
    evidenceChunkId: params.evidenceChunkId,
    correctedAt: new Date().toISOString(),
  };

  const result = await db.transaction(async (tx) => {
    const [updatedMemory] = await tx
      .update(memories)
      .set({
        content: correctedContent,
        embedding: correctedEmbedding,
      })
      .where(
        and(
          eq(memories.id, params.memoryId),
          eq(memories.workspaceId, params.workspaceId),
          eq(memories.vaultId, vaultId),
          inArray(memories.memoryType, ["document", "company"]),
          eq(memories.isCurrent, true),
          isNull(memories.deletedAt),
        ),
      )
      .returning({
        id: memories.id,
        content: memories.content,
        category: memories.category,
        scope: memories.scope,
        project: memories.project,
        memoryType: memories.memoryType,
        createdAt: memories.createdAt,
      });

    await tx
      .delete(memoryFeedback)
      .where(
        and(
          eq(memoryFeedback.memoryId, params.memoryId),
          inArray(memoryFeedback.type, ["wrong", "outdated", "not_helpful"]),
        ),
      );

    await tx.insert(memoryFeedback).values({
      memoryId: params.memoryId,
      userId: params.userId,
      type: feedbackType,
      context: JSON.stringify(correctionMetadata).slice(0, 4000),
    });

    let updatedChunkCount = 0;
    if (correctedChunkContent && correctedChunkEmbedding) {
      const evidenceConditions = [
        eq(memoryEvidence.memoryId, params.memoryId),
        eq(memoryEvidence.vaultId, vaultId),
        eq(memorySources.workspaceId, params.workspaceId),
        eq(memorySources.vaultId, vaultId),
        eq(memorySourceChunks.workspaceId, params.workspaceId),
        eq(memorySourceChunks.vaultId, vaultId),
        eq(memorySourceChunks.sourceId, memoryEvidence.sourceId),
      ];
      if (params.evidenceChunkId) {
        evidenceConditions.push(
          eq(memorySourceChunks.id, params.evidenceChunkId),
        );
      }

      const chunks = await tx
        .select({
          id: memorySourceChunks.id,
          metadata: memorySourceChunks.metadata,
        })
        .from(memoryEvidence)
        .innerJoin(
          memorySourceChunks,
          eq(memoryEvidence.chunkId, memorySourceChunks.id),
        )
        .innerJoin(memorySources, eq(memoryEvidence.sourceId, memorySources.id))
        .where(and(...evidenceConditions));

      for (const chunk of chunks) {
        await tx
          .update(memorySourceChunks)
          .set({
            content: correctedChunkContent,
            contextualContent: correctedChunkContent,
            embedding: correctedChunkEmbedding,
            tokenCount: estimateTokens(correctedChunkContent),
            contentHash: hashContent(correctedChunkContent),
            metadata: mergeChunkMetadata(chunk.metadata, {
              correction: correctionMetadata,
            }),
          })
          .where(eq(memorySourceChunks.id, chunk.id));
      }

      const chunkIds = chunks.map((chunk) => chunk.id);
      if (chunkIds.length > 0) {
        await tx
          .update(memoryEvidence)
          .set({
            quote: correctedChunkContent.slice(0, 1000),
            confidence: 1,
          })
          .where(
            and(
              eq(memoryEvidence.memoryId, params.memoryId),
              inArray(memoryEvidence.chunkId, chunkIds),
            ),
          );

        const evidenceRows = await tx
          .select({
            id: memoryEvidence.id,
            metadata: memoryEvidence.metadata,
          })
          .from(memoryEvidence)
          .where(
            and(
              eq(memoryEvidence.memoryId, params.memoryId),
              inArray(memoryEvidence.chunkId, chunkIds),
            ),
          );

        for (const evidence of evidenceRows) {
          await tx
            .update(memoryEvidence)
            .set({
              metadata: mergeChunkMetadata(evidence.metadata, {
                correction: correctionMetadata,
              }),
            })
            .where(eq(memoryEvidence.id, evidence.id));
        }
      }

      updatedChunkCount = chunkIds.length;
    }

    return { updatedMemory, updatedChunkCount };
  });

  if (!result.updatedMemory) {
    throw new Error("Memory not found");
  }

  return {
    success: true,
    memory: result.updatedMemory,
    updatedChunkCount: result.updatedChunkCount,
  };
}

interface ListMemoryEvidenceParams {
  userId: string;
  workspaceId: string;
  vaultId?: string;
  memoryId: string;
}

/**
 * Lists the source chunks a workspace memory was extracted from, via the
 * `memory_evidence` linkage. Authorized to workspace members; the memory must
 * belong to this workspace's vault.
 */
export async function listContextVaultMemoryEvidence(
  params: ListMemoryEvidenceParams,
) {
  await requireWorkspaceMember(params.userId, params.workspaceId);
  const vaultId = await resolveVaultForWorkspace(
    params.workspaceId,
    params.vaultId,
  );

  const [memory] = await db
    .select({ id: memories.id })
    .from(memories)
    .where(
      and(
        eq(memories.id, params.memoryId),
        eq(memories.workspaceId, params.workspaceId),
        eq(memories.vaultId, vaultId),
        inArray(memories.memoryType, ["document", "company"]),
        isNull(memories.deletedAt),
      ),
    )
    .limit(1);

  if (!memory) {
    throw new Error("Memory not found");
  }

  const rows = await db
    .select({
      chunkId: memorySourceChunks.id,
      sourceId: memorySourceChunks.sourceId,
      chunkIndex: memorySourceChunks.chunkIndex,
      sectionPath: memorySourceChunks.sectionPath,
      pageNumber: memorySourceChunks.pageNumber,
      content: memorySourceChunks.content,
      title: memorySources.title,
      quote: memoryEvidence.quote,
      confidence: memoryEvidence.confidence,
    })
    .from(memoryEvidence)
    .innerJoin(
      memorySourceChunks,
      eq(memoryEvidence.chunkId, memorySourceChunks.id),
    )
    .innerJoin(memorySources, eq(memoryEvidence.sourceId, memorySources.id))
    .where(
      and(
        eq(memoryEvidence.memoryId, params.memoryId),
        eq(memoryEvidence.vaultId, vaultId),
        eq(memorySourceChunks.workspaceId, params.workspaceId),
        eq(memorySourceChunks.vaultId, vaultId),
        eq(memorySources.workspaceId, params.workspaceId),
        eq(memorySources.vaultId, vaultId),
        eq(memorySourceChunks.sourceId, memoryEvidence.sourceId),
      ),
    )
    .orderBy(asc(memorySourceChunks.chunkIndex), asc(memoryEvidence.createdAt));

  return { evidence: rows };
}

export async function getContextVaultHierarchy(
  userId: string,
  workspaceId: string,
  vaultId?: string,
) {
  await requireWorkspaceMember(userId, workspaceId);
  const resolvedVaultId = await resolveVaultForWorkspace(workspaceId, vaultId);

  const rows = await db
    .select({
      scope: memories.scope,
      project: memories.project,
      count: sql<number>`count(*)::int`,
    })
    .from(memories)
    .where(
      and(
        eq(memories.workspaceId, workspaceId),
        eq(memories.vaultId, resolvedVaultId),
        inArray(memories.memoryType, ["document", "company"]),
        eq(memories.isCurrent, true),
        isNull(memories.deletedAt),
      ),
    )
    .groupBy(memories.scope, memories.project)
    .orderBy(asc(memories.scope), asc(memories.project));

  const global = {
    count: 0,
    projects: [] as Array<{ name: string; value: string; count: number }>,
  };
  const scopes = new Map<
    string,
    {
      name: string;
      count: number;
      projects: Array<{ name: string; value: string; count: number }>;
    }
  >();

  for (const row of rows) {
    const project = {
      name: row.project ?? "No project",
      value: row.project ?? NO_PROJECT_FILTER_VALUE,
      count: row.count,
    };

    if (row.scope === null) {
      global.count += row.count;
      global.projects.push(project);
      continue;
    }

    const scope = scopes.get(row.scope) ?? {
      name: row.scope,
      count: 0,
      projects: [],
    };
    scope.count += row.count;
    scope.projects.push(project);
    scopes.set(row.scope, scope);
  }

  return {
    global,
    scopes: Array.from(scopes.values()).sort((left, right) =>
      left.name.localeCompare(right.name),
    ),
  };
}
