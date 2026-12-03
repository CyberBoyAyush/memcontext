import {
  generateEmbedding as openrouterGenerateEmbedding,
  expandMemory as openrouterExpandMemory,
  extractAtomicMemories as openrouterExtractAtomicMemories,
  extractTranscriptMemories as openrouterExtractTranscriptMemories,
  generateQueryVariants as openrouterGenerateQueryVariants,
} from "../lib/openrouter.js";
import type { ExpandMemoryResult } from "../lib/openrouter.js";
import type { ExtractionKind, TranscriptMemory } from "../lib/transcript-extraction.js";
import { logger } from "../lib/logger.js";
import type { TimingContext } from "../utils/timing.js";
import { withTiming } from "../utils/timing.js";

export type { ExpandMemoryResult };

export async function generateEmbedding(
  text: string,
  timing?: TimingContext,
): Promise<number[]> {
  if (!text || text.trim().length === 0) {
    logger.warn("attempted to generate embedding for empty text");
    throw new Error("Cannot generate embedding for empty text");
  }

  if (timing) {
    return withTiming(timing, "embedding", () =>
      openrouterGenerateEmbedding(text),
    );
  }

  return openrouterGenerateEmbedding(text);
}

export async function expandMemory(
  content: string,
  timing?: TimingContext,
  options?: Parameters<typeof openrouterExpandMemory>[1],
): Promise<ExpandMemoryResult> {
  if (!content || content.trim().length === 0) {
    return {
      expandedContent: content,
      temporalCategory: "permanent",
      suggestedTtlDays: null,
    };
  }

  if (timing) {
    return withTiming(timing, "expand_memory", () =>
      openrouterExpandMemory(content, options),
    );
  }

  return openrouterExpandMemory(content, options);
}

export async function generateQueryVariants(
  query: string,
  timing?: TimingContext,
): Promise<string[]> {
  if (!query || query.trim().length === 0) {
    return [];
  }

  if (timing) {
    return withTiming(timing, "generate_variants", () =>
      openrouterGenerateQueryVariants(query),
    );
  }

  return openrouterGenerateQueryVariants(query);
}

export async function extractAtomicMemories(
  content: string,
  timing?: TimingContext,
): Promise<string[]> {
  if (!content || content.trim().length === 0) {
    return [];
  }

  if (timing) {
    return withTiming(timing, "extract_atomic_memories", () =>
      openrouterExtractAtomicMemories(content),
    );
  }

  return openrouterExtractAtomicMemories(content);
}

export async function extractTranscriptMemories(
  content: string,
  date?: string,
  kind?: ExtractionKind,
): Promise<TranscriptMemory[]> {
  if (!content || content.trim().length === 0) {
    return [];
  }
  return openrouterExtractTranscriptMemories(content, date, kind);
}
