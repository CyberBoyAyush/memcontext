import { createHash } from "node:crypto";

export const NO_PROJECT_FILTER_VALUE = "__memcontext_no_project__";

export type DocumentSourceType =
  | "pdf"
  | "markdown"
  | "text"
  | "docx"
  | "html"
  | "url"
  | "csv"
  | "png"
  | "jpg"
  | "jpeg"
  | "webp"
  | "tiff";

export function hashContent(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.trim().split(/\s+/).filter(Boolean).length * 1.25);
}

export function normalizeText(content: string): string {
  return content
    .replace(/\r\n/g, "\n")
    .replace(/\u0000/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
}

export function getPayloadPublicUrl(payload: unknown) {
  if (typeof payload !== "object" || payload === null) return null;
  return "publicUrl" in payload ? (payload.publicUrl as string | null) : null;
}

export function mergeChunkMetadata(
  metadata: unknown,
  updates: Record<string, unknown>,
) {
  return {
    ...(typeof metadata === "object" && metadata !== null ? metadata : {}),
    ...updates,
  };
}

export function toContextVaultDocument(source: {
  id: string;
  title: string | null;
  sourceType: string;
  status: string;
  chunkCount: number | null;
  extractedCount: number | null;
  totalChunks?: number | null;
  processedChunks?: number | null;
  processingPhase?: string | null;
  heartbeatAt?: Date | null;
  scope: string | null;
  project: string | null;
  createdAt: Date;
  completedAt: Date | null;
  error: string | null;
  payload?: unknown;
}) {
  return {
    id: source.id,
    title: source.title,
    sourceType: source.sourceType,
    status: source.status,
    chunkCount: source.chunkCount ?? 0,
    extractedCount: source.extractedCount ?? 0,
    totalChunks: source.totalChunks ?? source.chunkCount ?? 0,
    processedChunks: source.processedChunks ?? source.chunkCount ?? 0,
    processingPhase: source.processingPhase,
    heartbeatAt: source.heartbeatAt,
    scope: source.scope,
    project: source.project,
    createdAt: source.createdAt,
    completedAt: source.completedAt,
    error: source.error,
    publicUrl: getPayloadPublicUrl(source.payload),
  };
}
