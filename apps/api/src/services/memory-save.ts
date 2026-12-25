import { redactSecrets, isOnlySecret } from "../lib/redact.js";
import { logger } from "../lib/logger.js";
import { normalizeScope, normalizeProjectName } from "../utils/index.js";
import { getOrCreateDefaultWorkspace } from "./subscription.js";
import type { MemoryCategory, MemorySource } from "@memcontext/types";
import { type SaveMemoryParams, type SaveMemoryResult, NO_PROJECT_FILTER_VALUE } from "./memory-shared.js";
import { enqueueLongMemorySource } from "./memory-queue.js";
import { saveAtomicMemory } from "./memory-store.js";

const LONG_CONTENT_THRESHOLD = 800;
const GATED_LONG_CONTENT_THRESHOLD = 350;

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
