// Quality gate for memories an AI agent saves on its own (MCP save_memory): keep durable knowledge, skip noise.
import type { MemoryCategory } from "@memcontext/types";
import { decide, type ChoiceQuestion, type NoulQuestion } from "./decisions.js";
import { logger } from "./logger.js";

/** Below this probability of being durable, an agent-written memory is not saved. Biased towards keeping. */
export const KEEP_THRESHOLD = 0.35;

const CATEGORIES = ["preference", "decision", "fact", "context"] as const;

export const GATE_QUESTIONS = {
  durable: {
    type: "noul",
    instructions:
      "An AI coding or chat agent wants to save this note to the user's long-term memory, which every future session in every app will see. Is it durable knowledge worth keeping for weeks?",
    criteria: {
      true:
        "Durable: a preference or working rule of the user; a decision with its reason; a convention; a lasting fact about the user, their team, clients, products, architecture, environments or where key things live; a lasting plan, deadline or ownership; a root cause or an outcome that shipped. Anything the user asked to remember.",
      false:
        "Noise: the current task request or instructions for this one task; a brief or report requirements for a sub-agent; narration of what the agent read, ran, edited, tested or reviewed; test counts, timings, review-pass results; transient state (what is running, failing or uncommitted right now); line-level code details readable from the repository (what one function does, column lists, constants); one-off numbers from a query; vague or empty statements.",
    },
  } satisfies NoulQuestion,
  category: {
    type: "choice",
    instructions: "Which kind of memory is this note?",
    criteria: {
      preference: "How the user likes things done: tools, style, workflow, communication.",
      decision: "A choice that was made, usually with a reason.",
      fact: "An objective fact about the user, their work, systems or environment.",
      context: "Background, a goal, plan, deadline or current focus.",
    },
  } satisfies ChoiceQuestion,
};

export interface GateVerdict {
  keep: boolean;
  /** Probability (0-1) that the note is durable; undefined when the gate could not run. */
  score?: number;
  category?: MemoryCategory;
}

/** Pure decision from the model's answers (exported for tests). */
export function verdictFrom(answers: { durable: { noul: number }; category?: { choice: string } }, threshold = KEEP_THRESHOLD): GateVerdict {
  const score = answers.durable.noul;
  const category = CATEGORIES.find((c) => c === answers.category?.choice);
  return { keep: score >= threshold, score, ...(category ? { category } : {}) };
}

/** Judge an agent-written memory. Fails open: when the classifier is unavailable, the memory is kept. */
export async function judgeAgentMemory(content: string): Promise<GateVerdict> {
  try {
    const { answers } = await decide({ note: content }, GATE_QUESTIONS, { operation: "agent_memory_gate", timeoutMs: 4_000 });
    return verdictFrom(answers);
  } catch (error) {
    logger.warn({ errorMessage: error instanceof Error ? error.message : String(error) }, "agent memory gate unavailable, keeping");
    return { keep: true };
  }
}

export const GATE_SKIP_MESSAGE =
  "Not saved: this looks like task progress or session detail, not durable knowledge. MemContext keeps preferences, decisions, conventions and lasting facts; conversations are captured automatically. Do not retry. Only if the user explicitly asked you to remember it, save it again with userRequested: true.";
