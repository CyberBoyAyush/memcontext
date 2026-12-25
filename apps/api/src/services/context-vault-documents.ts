import { resolveVaultForWorkspace } from "./subscription.js";
import { db, memorySources, memoryEvidence, memoryRelations, memories } from "../db/index.js";
import { and, eq, inArray, sql, or, isNull, desc } from "drizzle-orm";
import { requireWorkspaceMember } from "./workspace.js";
import { deleteDocumentObject } from "./document-storage.js";
import { logger } from "../lib/logger.js";
import { toContextVaultDocument, getPayloadPublicUrl } from "./context-vault-shared.js";

export async function cancelContextVaultDocument(params: {
  userId: string;
  documentId: string;
  workspaceId: string;
  vaultId?: string;
}) {
  const resolvedVaultId = await resolveVaultForWorkspace(
    params.workspaceId,
    params.vaultId,
  );
  const [document] = await db
    .select()
    .from(memorySources)
    .where(
      and(
        eq(memorySources.id, params.documentId),
        eq(memorySources.workspaceId, params.workspaceId),
        eq(memorySources.vaultId, resolvedVaultId),
      ),
    )
    .limit(1);

  if (!document?.workspaceId) {
    throw new Error("Document not found");
  }

  const membership = await requireWorkspaceMember(
    params.userId,
    params.workspaceId,
  );
  if (membership.role === "viewer") {
    throw new Error("Viewers cannot cancel workspace document processing");
  }

  const [updated] = await db
    .update(memorySources)
    .set({
      status: "cancelled",
      error: "Cancelled by user",
      lockedAt: null,
      heartbeatAt: null,
      nextRunAt: null,
      completedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(memorySources.id, params.documentId),
        eq(memorySources.workspaceId, params.workspaceId),
        eq(memorySources.vaultId, resolvedVaultId),
        inArray(memorySources.status, ["pending", "processing", "retrying"]),
      ),
    )
    .returning();

  return {
    cancelled: !!updated,
    documentId: params.documentId,
  };
}

export async function deleteContextVaultDocument(params: {
  userId: string;
  documentId: string;
  workspaceId: string;
  vaultId?: string;
}) {
  const resolvedVaultId = await resolveVaultForWorkspace(
    params.workspaceId,
    params.vaultId,
  );
  const [document] = await db
    .select()
    .from(memorySources)
    .where(
      and(
        eq(memorySources.id, params.documentId),
        eq(memorySources.workspaceId, params.workspaceId),
        eq(memorySources.vaultId, resolvedVaultId),
      ),
    )
    .limit(1);

  if (!document?.workspaceId) {
    throw new Error("Document not found");
  }

  const membership = await requireWorkspaceMember(
    params.userId,
    params.workspaceId,
  );
  if (membership.role === "viewer") {
    throw new Error("Viewers cannot delete workspace documents");
  }
  const workspaceId = params.workspaceId;

  const result = await db.transaction(async (tx) => {
    const evidenceRows = await tx
      .select({ memoryId: memoryEvidence.memoryId })
      .from(memoryEvidence)
      .innerJoin(memorySources, eq(memoryEvidence.sourceId, memorySources.id))
      .where(
        and(
          eq(memoryEvidence.sourceId, params.documentId),
          eq(memorySources.workspaceId, workspaceId),
          eq(memorySources.vaultId, resolvedVaultId),
        ),
      );
    const memoryIds = Array.from(
      new Set(evidenceRows.map((row) => row.memoryId)),
    );

    const sharedRows =
      memoryIds.length === 0
        ? []
        : await tx
            .select({ memoryId: memoryEvidence.memoryId })
            .from(memoryEvidence)
            .innerJoin(
              memorySources,
              eq(memoryEvidence.sourceId, memorySources.id),
            )
            .where(
              and(
                inArray(memoryEvidence.memoryId, memoryIds),
                eq(memorySources.workspaceId, workspaceId),
                sql`${memoryEvidence.sourceId} <> ${params.documentId}`,
              ),
            );
    const sharedMemoryIds = new Set(sharedRows.map((row) => row.memoryId));
    const exclusiveMemoryIds = memoryIds.filter(
      (memoryId) => !sharedMemoryIds.has(memoryId),
    );

    if (exclusiveMemoryIds.length > 0) {
      await tx
        .delete(memoryRelations)
        .where(
          and(
            eq(memoryRelations.workspaceId, workspaceId),
            or(
              inArray(memoryRelations.sourceId, exclusiveMemoryIds),
              inArray(memoryRelations.targetId, exclusiveMemoryIds),
            ),
          ),
        );
      await tx
        .update(memories)
        .set({ deletedAt: sql`NOW()` })
        .where(
          and(
            inArray(memories.id, exclusiveMemoryIds),
            eq(memories.workspaceId, workspaceId),
            eq(memories.vaultId, resolvedVaultId),
            eq(memories.memoryType, "document"),
            isNull(memories.deletedAt),
          ),
        );
    }

    const [deletedDocument] = await tx
      .delete(memorySources)
      .where(
        and(
          eq(memorySources.id, params.documentId),
          eq(memorySources.workspaceId, workspaceId),
          eq(memorySources.vaultId, resolvedVaultId),
        ),
      )
      .returning();

    if (!deletedDocument) {
      throw new Error("Document not found");
    }

    return {
      deletedDocument,
      deletedMemoryCount: exclusiveMemoryIds.length,
      preservedMemoryCount: sharedMemoryIds.size,
    };
  });

  if (document.storageKey) {
    deleteDocumentObject(document.storageKey).catch((error) => {
      logger.warn(
        {
          memorySourceId: document.id,
          storageKey: document.storageKey,
          errorMessage: error instanceof Error ? error.message : String(error),
        },
        "context vault document object delete failed",
      );
    });
  }

  return {
    deleted: true,
    documentId: params.documentId,
    deletedMemoryCount: result.deletedMemoryCount,
    preservedMemoryCount: result.preservedMemoryCount,
  };
}

export async function listContextVaultDocuments(
  userId: string,
  workspaceId: string,
  vaultId?: string,
) {
  await requireWorkspaceMember(userId, workspaceId);
  const resolvedVaultId = await resolveVaultForWorkspace(workspaceId, vaultId);

  const documents = await db
    .select({
      id: memorySources.id,
      title: memorySources.title,
      sourceType: memorySources.sourceType,
      status: memorySources.status,
      chunkCount: memorySources.chunkCount,
      extractedCount: memorySources.extractedCount,
      totalChunks: memorySources.totalChunks,
      processedChunks: memorySources.processedChunks,
      processingPhase: memorySources.processingPhase,
      heartbeatAt: memorySources.heartbeatAt,
      project: memorySources.project,
      scope: memorySources.scope,
      createdAt: memorySources.createdAt,
      completedAt: memorySources.completedAt,
      error: memorySources.error,
      payload: memorySources.payload,
    })
    .from(memorySources)
    .where(
      and(
        eq(memorySources.workspaceId, workspaceId),
        eq(memorySources.vaultId, resolvedVaultId),
        sql`${memorySources.sourceType} IN ('pdf', 'markdown', 'text', 'docx', 'html', 'url', 'csv', 'png', 'jpg', 'jpeg', 'webp', 'tiff')`,
      ),
    )
    .orderBy(desc(memorySources.createdAt));

  return {
    documents: documents.map(toContextVaultDocument),
  };
}

interface ListDocumentMemoriesParams {
  userId: string;
  workspaceId: string;
  vaultId?: string;
  documentId: string;
}

/**
 * Lists every memory extracted from a single document (memory source),
 * resolved through the `memory_evidence` linkage.
 */
export async function listContextVaultDocumentMemories(
  params: ListDocumentMemoriesParams,
) {
  await requireWorkspaceMember(params.userId, params.workspaceId);
  const vaultId = await resolveVaultForWorkspace(
    params.workspaceId,
    params.vaultId,
  );

  const [source] = await db
    .select({
      id: memorySources.id,
      title: memorySources.title,
      workspaceId: memorySources.workspaceId,
      vaultId: memorySources.vaultId,
      payload: memorySources.payload,
    })
    .from(memorySources)
    .where(eq(memorySources.id, params.documentId))
    .limit(1);

  if (
    !source ||
    source.workspaceId !== params.workspaceId ||
    source.vaultId !== vaultId
  ) {
    throw new Error("Document not found");
  }

  const sourceUrl = getPayloadPublicUrl(source.payload);

  const rows = await db
    .selectDistinctOn([memories.id], {
      id: memories.id,
      content: memories.content,
      category: memories.category,
      scope: memories.scope,
      project: memories.project,
      memoryType: memories.memoryType,
      createdAt: memories.createdAt,
    })
    .from(memories)
    .innerJoin(memoryEvidence, eq(memoryEvidence.memoryId, memories.id))
    .where(
      and(
        eq(memoryEvidence.sourceId, params.documentId),
        // Defense-in-depth: keep results inside this workspace's vault.
        eq(memories.workspaceId, params.workspaceId),
        eq(memories.vaultId, vaultId),
        inArray(memories.memoryType, ["document", "company"]),
        eq(memories.isCurrent, true),
        isNull(memories.deletedAt),
      ),
    )
    .orderBy(memories.id);

  const sorted = [...rows]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((row) => ({
      ...row,
      sourceId: source.id,
      sourceTitle: source.title,
      sourceUrl,
    }));

  return {
    document: { id: source.id, title: source.title, publicUrl: sourceUrl },
    memories: sorted,
    total: sorted.length,
  };
}
