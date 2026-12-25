import type { MemoryCategory, MemorySource, SaveMemoryResponse } from "@memcontext/types";
import type { TimingContext } from "../utils/timing.js";

/** Facts whose model work runs ahead of the ordered dedupe-and-insert step in background batches. */
export const SAVE_LOOKAHEAD = 6;
export const NO_PROJECT_FILTER_VALUE = "__memcontext_no_project__";

export interface SaveMemoryParams {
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

export type SaveMemoryResult =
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
