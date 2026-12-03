import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import type { ApiClient } from "./lib/api-client.js";
import type {
  SaveMemoryResponse,
  SearchMemoryResponse,
  UpdateMemoryResponse,
} from "@memcontext/types";

// Sent as MCP server `instructions`. ChatGPT and Codex read the first ~512 chars, so the key rules come first.
export const SERVER_INSTRUCTIONS =
  "MemContext is the user's memory shared across all their AI apps (ChatGPT, Claude, Codex, Cursor, coding agents). " +
  "If no MemContext memory was provided in your context and the request may depend on the user's preferences, ongoing work or past decisions, call search_memory once at the start with the user's request; if memory was provided, use it first and search only for something it is missing. " +
  "Call save_memory when the user shares or CHANGES a preference, decision, plan, date or fact (say what it replaced). " +
  "If work is left unfinished, save 'In progress: <task> — next: <step>' with the project. " +
  "Never save passwords, API keys or card numbers.";

// Entry-point tools stay loaded in hosts that defer MCP tools behind a search step (Claude Code tool search).
const ALWAYS_LOAD = { "anthropic/alwaysLoad": true };

const saveMemorySchema = {
  content: z
    .string()
    .describe(
      "Clear, atomic memory to save. Write as a complete, searchable statement. " +
        "Good: 'User prefers TypeScript over JavaScript for type safety'. " +
        "Bad: 'User likes coding' (too vague), 'TS > JS' (not searchable).",
    ),
  category: z
    .enum(["preference", "fact", "decision", "context"])
    .optional()
    .describe(
      "preference: user likes/dislikes (e.g., 'prefers dark mode'). " +
        "fact: objective info (e.g., 'uses MacOS'). " +
        "decision: choices made (e.g., 'chose PostgreSQL for DB'). " +
        "context: background info (e.g., 'working on e-commerce app').",
    ),
  project: z
    .string()
    .optional()
    .describe(
      "ONLY for project-specific memories when a clear project/app name is already known. " +
        "OMIT if unsure. Examples: 'memcontext', 'carq'. Avoid vague names like '123' or 'abc'. " +
        "Format: lowercase, no spaces.",
    ),
  userRequested: z
    .boolean()
    .optional()
    .describe(
      "true ONLY when the user explicitly asked you to remember or save this ('remember that…', 'save this', 'from now on…'). " +
        "Leave unset for saves you decide on yourself.",
    ),
};

const searchMemorySchema = {
  query: z
    .string()
    .describe(
      "Natural language description of what to find - use complete sentences, not keywords. " +
        "Good: 'What package manager does the user prefer?', 'How should database transactions be handled?'. " +
        "Bad: 'package manager', 'db transactions' (keywords reduce match quality).",
    ),
  limit: z
    .number()
    .min(1)
    .max(10)
    .optional()
    .default(5)
    .describe(
      "Number of results (1-10, default: 5). Use higher for broad topics.",
    ),
  category: z
    .enum(["preference", "fact", "decision", "context"])
    .optional()
    .describe("Filter by type. OMIT to search all categories."),
  project: z
    .string()
    .optional()
    .describe(
      "Current project (lowercase, no spaces). Results are that project's memories plus user-wide ones " +
        "(preferences); other projects are left out. OMIT when unsure or to search everything.",
    ),
  threshold: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe(
      "Advanced, normally omit: results are already reranked for relevance. " +
        "Maximum vector distance from 0 to 1 (lower = stricter).",
    ),
};

const updateMemorySchema = {
  memoryId: z
    .string()
    .describe("The memory ID to update. Use the ID returned by search_memory."),
  content: z
    .string()
    .describe(
      "Correct replacement memory text. Use a complete, searchable statement.",
    ),
  category: z
    .enum(["preference", "fact", "decision", "context"])
    .optional()
    .describe("Updated memory category, if it should change."),
  project: z
    .string()
    .optional()
    .describe(
      "Updated project grouping. ONLY set when a clear project/app name is known.",
    ),
};

type SaveMemoryInput = z.infer<z.ZodObject<typeof saveMemorySchema>>;
type SearchMemoryInput = z.infer<z.ZodObject<typeof searchMemorySchema>>;
type UpdateMemoryInput = z.infer<z.ZodObject<typeof updateMemorySchema>>;

const day = (value: Date | string) => String(value).slice(0, 10);

/** One search hit, compact: content, project and day (staleness), what it replaced, and the id for updates. */
export function formatSearchResult(
  m: SearchMemoryResponse["memories"][number],
  index: number,
): string {
  const meta = [m.project, day(m.createdAt)].filter(Boolean).join(", ");
  const label = m.kind === "handoff" ? "[in progress] " : "";
  let line = `${index + 1}. ${label}${m.content} (${meta}) [id: ${m.id}]`;
  const before = m.previous?.[0];
  if (before) line += ` (was: "${before.content.length > 100 ? `${before.content.slice(0, 99)}…` : before.content}")`;
  return line;
}

function normalizeProject(project: string | undefined): string | undefined {
  if (!project) return undefined;
  return project
    .toLowerCase()
    .replace(/[\s_-]+/g, "")
    .replace(/[^a-z0-9]/g, "");
}

export function registerTools(server: McpServer, apiClient: ApiClient): void {
  server.registerTool(
    "save_memory",
    {
      title: "Save Memory",
      description:
        "Saves durable user or project knowledge so every AI app can use it later. Save the moment one of these happens (don't batch): " +
        "(1) the user shares or changes a preference, like or dislike; " +
        "(2) the user corrects your approach or says how they want things done; " +
        "(3) a technology, architecture or design decision is final; " +
        "(4) the user says 'remember', 'save this' or similar; " +
        "(5) you learn a durable project fact or convention (stack, structure, naming, reusable pattern). " +
        "When something already decided CHANGES (a date, plan, tool, budget), save the new value and what it replaced, e.g. 'Wedding moved to Dec 19 (was Dec 12)'. " +
        "When work is left unfinished, save 'In progress: <what> — next: <exact next step>' with the project; it replaces the previous in-progress note. " +
        "Do NOT save: the current task request or your instructions, what you ran/read/edited, test results, progress updates, " +
        "briefs for sub-agents, code details readable from the repo, or anything with no value weeks from now (conversations are captured automatically). " +
        "Re-saving a known fact is safe (duplicates are merged). Longer notes come back 'accepted' and are split into atomic facts in the background. " +
        "Saves you decide on yourself are kept only if they are durable knowledge; otherwise the result is status 'skipped' with a reason, which is expected: do not retry. " +
        "When the user explicitly asked you to remember something, set userRequested: true so it bypasses that quality check.",
      inputSchema: z.object(saveMemorySchema),
      _meta: ALWAYS_LOAD,
    },
    async (args: SaveMemoryInput) => {
      try {
        const response = await apiClient.post<SaveMemoryResponse>(
          "/api/memories",
          {
            content: args.content,
            category: args.category,
            project: normalizeProject(args.project),
            source: "mcp",
            ...(args.userRequested ? { userRequested: true } : {}),
          },
        );

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(response, null, 2),
            },
          ],
        };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Unknown error";
        return {
          content: [
            {
              type: "text" as const,
              text: `Error saving memory: ${message}`,
            },
          ],
          isError: true,
        };
      }
    },
  );

  server.registerTool(
    "search_memory",
    {
      title: "Search Memory",
      description:
        "Searches the user's long-term memory (decisions, preferences, conventions, past and in-progress work). " +
        "If no MemContext memory block (<memcontext>) is in your context, call it once at the start of a conversation whose request may depend on user preferences, project context or past decisions. " +
        "If memory was already provided, use it first and search once, with a specific question, only when something you need is missing. " +
        "Also search when: " +
        "(1) You are about to make a meaningful decision — check if a past decision already exists. " +
        "(2) You are about to assume user preferences, tools, stack, or workflow — search instead of assuming. " +
        "(3) You need context about a project's conventions, patterns, or history. " +
        "(4) The user references past context ('do you remember', 'what did we decide', 'last time'). " +
        "Prefer searching over assuming — it is faster than making wrong assumptions. " +
        "If no results are found, proceed normally.",
      inputSchema: z.object(searchMemorySchema),
      _meta: ALWAYS_LOAD,
    },
    async (args: SearchMemoryInput) => {
      try {
        const response = await apiClient.get<SearchMemoryResponse>(
          "/api/memories/search",
          {
            query: args.query,
            limit: args.limit,
            category: args.category,
            project: normalizeProject(args.project),
            includeGlobal: args.project ? "true" : undefined,
            threshold: args.threshold,
          },
        );

        if (response.found === 0) {
          return {
            content: [
              {
                type: "text" as const,
                text: "No relevant memories found for this query.",
              },
            ],
          };
        }

        const formattedMemories = response.memories
          .map((m, i) => formatSearchResult(m, i))
          .join("\n");

        return {
          content: [
            {
              type: "text" as const,
              text: `Found ${response.found} relevant memories:\n${formattedMemories}`,
            },
          ],
        };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Unknown error";
        return {
          content: [
            {
              type: "text" as const,
              text: `Error searching memories: ${message}`,
            },
          ],
          isError: true,
        };
      }
    },
  );

  server.registerTool(
    "memory_feedback",
    {
      title: "Memory Feedback",
      description:
        "Rate a memory as helpful or not helpful to improve future retrieval quality. " +
        "Use after search results when a memory was particularly useful, irrelevant, outdated, or wrong. " +
        "If feedback is outdated or wrong and you know the corrected fact, call update_memory with the corrected content; feedback alone does not edit memory content.",
      inputSchema: z.object({
        memoryId: z
          .string()
          .describe(
            "The memory ID to rate. Use the ID returned by search_memory.",
          ),
        type: z
          .enum(["helpful", "not_helpful", "outdated", "wrong"])
          .describe("Type of feedback for the memory."),
        context: z
          .string()
          .optional()
          .describe(
            "Optional context explaining why this feedback is being submitted.",
          ),
      }),
    },
    async (args) => {
      try {
        await apiClient.post(`/api/memories/${args.memoryId}/feedback`, {
          type: args.type,
          context: args.context,
        });

        return {
          content: [
            {
              type: "text" as const,
              text: "Feedback recorded successfully.",
            },
          ],
        };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Unknown error";
        return {
          content: [
            {
              type: "text" as const,
              text: `Error submitting feedback: ${message}`,
            },
          ],
          isError: true,
        };
      }
    },
  );

  server.registerTool(
    "update_memory",
    {
      title: "Update Memory",
      description:
        "Correct or refine an existing saved memory. Use when search_memory returns a memory that is outdated, wrong, incomplete, or needs better wording, and you know the corrected content. " +
        "This updates the saved memory and refreshes retrieval embeddings. Use memory_feedback separately to rate retrieval quality.",
      inputSchema: z.object(updateMemorySchema),
    },
    async (args: UpdateMemoryInput) => {
      try {
        const response = await apiClient.patch<UpdateMemoryResponse>(
          `/api/memories/${args.memoryId}`,
          {
            content: args.content,
            category: args.category,
            project: normalizeProject(args.project),
          },
        );

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(response, null, 2),
            },
          ],
        };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Unknown error";
        return {
          content: [
            {
              type: "text" as const,
              text: `Error updating memory: ${message}`,
            },
          ],
          isError: true,
        };
      }
    },
  );

  server.registerTool(
    "delete_memory",
    {
      title: "Delete Memory",
      description:
        "Soft-delete a specific memory by ID. Use when a memory was saved incorrectly or the user explicitly asks to remove it from future retrieval.",
      inputSchema: z.object({
        memoryId: z
          .string()
          .describe(
            "The memory ID to delete. Use the ID returned by search_memory.",
          ),
      }),
    },
    async (args) => {
      try {
        await apiClient.delete(`/api/memories/${args.memoryId}`);

        return {
          content: [
            {
              type: "text" as const,
              text: "Memory deleted successfully.",
            },
          ],
        };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Unknown error";
        return {
          content: [
            {
              type: "text" as const,
              text: `Error deleting memory: ${message}`,
            },
          ],
          isError: true,
        };
      }
    },
  );
}
