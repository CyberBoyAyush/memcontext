import type { MemoryCategory, SearchMemoryResponse, MemoryWithRelevance, MemoryVersionSummary } from "@memcontext/types";
import { type TimingContext, withTiming } from "../utils/timing.js";
import { cosineDistance, eq, isNull, sql, lt, or, ne, and, asc, inArray, notInArray, desc } from "drizzle-orm";
import { memories, db, memoryFeedback } from "../db/index.js";
import { normalizeScope, normalizeProjectName } from "../utils/index.js";
import { logger } from "../lib/logger.js";
import { generateEmbedding, generateQueryVariants } from "./embedding.js";
import { queryNeedsRewrite, rerankDocuments, rerankMemories } from "../lib/openrouter.js";
import { redactSecrets } from "../lib/redact.js";
import { NO_PROJECT_FILTER_VALUE } from "./memory-shared.js";

const SIMILARITY_THRESHOLD = 0.3;
const SEARCH_THRESHOLD = 0.6;

// Reranking: how many fused candidates the decision model scores, and the absolute score (0-1) a result needs.
// Chosen on 23 real prompts judged by 3 models: 0.4 keeps nearly all useful search results and drops ~60% of
// the junk.
const RERANK_CANDIDATES = 24;
const RERANK_BRANCH_DEPTH = 24;
const MAX_RERANK_CANDIDATES = 24;
export const MIN_RERANK_RELEVANCE = 0.5;
const RERANK_SEARCH_THRESHOLD = 0.8;

// Order of the results that pass the cutoff: rerank score, plus the fused search rank (the scores alone tie or
// nearly tie often) and the reranker's single best pick. Tuned on half of 340 questions over 2,292 real memories;
// on both halves it moved the right memory up and lost fewer of them than the score alone.
const SEARCH_RANK_WEIGHT = 0.3;
const BEST_PICK_WEIGHT = 0.2;
const SIMILAR_MEMORIES_LIMIT = 5;

interface SearchMemoriesParams {
  userId: string;
  workspaceId?: string;
  visibleUserId?: string;
  vaultId?: string;
  memoryTypes?: Array<"member" | "user" | "document" | "company">;
  query: string;
  limit?: number;
  category?: MemoryCategory;
  scope?: string;
  scopes?: string[];
  project?: string;
  timing?: TimingContext;
  threshold?: number;
  /**
   * Rerank the top candidates with the decision model: results below `minRelevance` are dropped and
   * `relevance` becomes the reranker's absolute score (0-1) instead of a share of the top hit.
   */
  rerank?: boolean;
  minRelevance?: number;
  /** "applicability" (default): memory-aware rubric with metadata; "direct": the generic document reranker. */
  rerankModel?: "applicability" | "direct";
  /** Project the request comes from: a hint for the reranker, never a filter. */
  projectHint?: string;
  /** When the reranker fails: keep the fused order (explicit search) or return nothing (automatic recall). */
  onRerankFailure?: "fused" | "empty";
  /** Force LLM query variants on or off (automatic recall turns them off). Otherwise `rewrite` decides. */
  expandVariants?: boolean;
  /**
   * "auto": the query is rewritten into variants only when it needs it - a fast decision model judges it vague
   * (checked in parallel with the first retrieval), or it finds fewer than 3 matches. "off": never rewritten.
   * Default: "off" for reranked searches (measured: rewrites added no answers, cost precision and ~3 s), while
   * non-reranked searches keep the sparse-results fallback.
   */
  rewrite?: "auto" | "off";
  /** Memories to leave out (e.g. already shown in this session), so ranking spends its slots on new ones. */
  excludeIds?: string[];
  /** Leave in-progress notes out of the ranking (callers that load the handoff separately). */
  excludeHandoffs?: boolean;
  /** With `project`: also match user-wide memories (no project), e.g. preferences that apply everywhere. */
  includeUnprojected?: boolean;
}

interface SimilarMemoryResult {
  id: string;
  content: string;
  category: string | null;
  scope: string | null;
  project: string | null;
  rootId: string | null;
  version: number;
  validUntil: Date | null;
  validFrom: Date | null;
  createdAt: Date;
  distance: number;
}

export async function findSimilarMemories(
  userId: string,
  embedding: number[],
  excludeId?: string,
  scope?: string,
  namespace?: {
    workspaceId?: string;
    vaultId?: string;
    memoryType?: "member" | "user" | "document" | "company";
    project?: string;
    /** Also match across the project boundary: project and user-wide (no project) memories. */
    acrossProjects?: boolean;
  },
): Promise<SimilarMemoryResult[]> {
  const start = performance.now();
  const distance = cosineDistance(memories.embedding, embedding);
  const normalizedScope = normalizeScope(scope);
  const effectiveMemoryType =
    namespace?.memoryType === "user" ? "member" : (namespace?.memoryType ?? "member");

  const conditions = [
    namespace?.workspaceId
      ? eq(memories.workspaceId, namespace.workspaceId)
      : eq(memories.userId, userId),
    eq(memories.isCurrent, true),
    isNull(memories.deletedAt),
    sql`(${memories.validUntil} IS NULL OR ${memories.validUntil} > NOW())`,
    lt(distance, SIMILARITY_THRESHOLD),
    eq(
      memories.memoryType,
      effectiveMemoryType,
    ),
    // In-progress notes have their own latest-wins chain; never dedupe facts against them.
    sql`${memories.kind} IS DISTINCT FROM 'handoff'`,
  ];

  if (effectiveMemoryType === "member") {
    conditions.push(eq(memories.userId, userId));
  }

  if (!namespace?.workspaceId) {
    conditions.push(isNull(memories.workspaceId));
  }
  if (namespace?.vaultId) {
    conditions.push(eq(memories.vaultId, namespace.vaultId));
  } else if (effectiveMemoryType === "member") {
    conditions.push(isNull(memories.vaultId));
  }

  conditions.push(
    normalizedScope
      ? eq(memories.scope, normalizedScope)
      : isNull(memories.scope),
  );
  if (namespace?.acrossProjects) {
    // A project save also sees user-wide memories; a user-wide save sees every project.
    if (namespace.project) conditions.push(or(eq(memories.project, namespace.project), isNull(memories.project))!);
  } else if (namespace && "project" in namespace) {
    conditions.push(
      namespace.project
        ? eq(memories.project, namespace.project)
        : isNull(memories.project),
    );
  }

  // Exclude specific memory if provided (used in updateMemory)
  if (excludeId) {
    conditions.push(ne(memories.id, excludeId));
  }

  const results = await db
    .select({
      id: memories.id,
      content: memories.content,
      category: memories.category,
      scope: memories.scope,
      project: memories.project,
      rootId: memories.rootId,
      version: memories.version,
      validUntil: memories.validUntil,
      validFrom: memories.validFrom,
      createdAt: memories.createdAt,
      distance,
    })
    .from(memories)
    .where(and(...conditions))
    .orderBy(asc(distance))
    .limit(SIMILAR_MEMORIES_LIMIT);

  const duration = Math.round(performance.now() - start);

  logger.debug(
    {
      userId,
      scope: normalizedScope,
      duration,
      found: results.length,
      excludeId,
      topSimilarity:
        results.length > 0
          ? Math.round((1 - (results[0].distance as number)) * 100) / 100
          : undefined,
    },
    "similar memories search completed",
  );

  return results as SimilarMemoryResult[];
}

/** Multiplier for a memory's rerank score from the user's negative feedback (never a boost: scores are absolute). */
function feedbackPenalty(fb?: { helpful: number; not_helpful: number; outdated: number; wrong: number }): number {
  if (!fb) return 1;
  if (fb.wrong > 0) return 0.3;
  if (fb.outdated > 0) return 0.5;
  if (fb.not_helpful > fb.helpful) return 0.7;
  return 1;
}
const QUERY_CACHE_SIZE = 500;

const queryEmbeddings = new Map<string, Promise<number[]>>();

const queryVariants = new Map<string, Promise<string[]>>();

/** Shares one model call per workspace and query, in flight or finished; failures are not kept. */
function cachedPerQuery<T>(cache: Map<string, Promise<T>>, owner: string, query: string, load: () => Promise<T>): Promise<T> {
  const key = `${owner}\u0000${query}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const pending = load();
  cache.set(key, pending);
  pending.catch(() => {
    if (cache.get(key) === pending) cache.delete(key);
  });
  if (cache.size > QUERY_CACHE_SIZE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return pending;
}

/** Query embeddings, cached per workspace in this process (retries and repeated questions skip the model call). */
export function cachedQueryEmbedding(owner: string, query: string, timing?: TimingContext): Promise<number[]> {
  return cachedPerQuery(queryEmbeddings, owner, query, () => generateEmbedding(query, timing));
}

/** Query rewrites, shared by the document and memory branches of one Context Vault search. */
export function cachedQueryVariants(owner: string, query: string, timing?: TimingContext): Promise<string[]> {
  const pending = cachedPerQuery(queryVariants, owner, query, () => generateQueryVariants(query, timing));
  // A failed rewrite comes back empty: ask again next time.
  pending.then((variants) => variants.length || queryVariants.delete(`${owner}\u0000${query}`)).catch(() => undefined);
  return pending;
}

export async function searchMemories(
  params: SearchMemoriesParams,
): Promise<SearchMemoryResponse> {
  const { userId, workspaceId, vaultId, query, limit = 5, category, timing } =
    params;
  const scope = normalizeScope(params.scope);
  const scopes = params.scopes
    ?.map((value) => normalizeScope(value))
    .filter((value): value is string => !!value);
  const noProject = params.project === NO_PROJECT_FILTER_VALUE;
  const project = noProject ? undefined : normalizeProjectName(params.project);
  // A reranked search lets the reranker decide relevance, so the vector stage only needs to be a loose net: long,
  // noisy prompts often have no memory within the strict distance, and their answers were lost before ranking.
  // Reranking covers at most MAX_RERANK_CANDIDATES; larger requests keep the fused order (and the strict cutoff).
  const rerank = Boolean(params.rerank) && limit <= MAX_RERANK_CANDIDATES;
  const threshold = params.threshold ?? (rerank ? RERANK_SEARCH_THRESHOLD : SEARCH_THRESHOLD);
  const memoryTypes = params.memoryTypes?.length
    ? params.memoryTypes
    : ["member"];
  const activeMemoryCondition = sql`(${memories.validUntil} IS NULL OR ${memories.validUntil} > NOW())`;
  // A reranked search scores a deeper pool than it shows; otherwise each branch fetches 2x the display limit.
  const branchLimit = rerank ? RERANK_BRANCH_DEPTH : Math.max(limit * 2, 10);

  const baseConditions = [
    workspaceId ? eq(memories.workspaceId, workspaceId) : eq(memories.userId, userId),
    eq(memories.isCurrent, true),
    isNull(memories.deletedAt),
    activeMemoryCondition,
    // `scope` is the isolation boundary: `scopes` never widens it.
    scope
      ? eq(memories.scope, scope)
      : scopes && scopes.length > 0
        ? inArray(memories.scope, scopes)
        : isNull(memories.scope),
    memoryTypes.length === 1 ? eq(memories.memoryType, memoryTypes[0]) : inArray(memories.memoryType, memoryTypes),
  ];
  if (params.visibleUserId) baseConditions.push(eq(memories.userId, params.visibleUserId));
  if (!workspaceId) baseConditions.push(isNull(memories.workspaceId));
  if (vaultId) baseConditions.push(eq(memories.vaultId, vaultId));
  else if (memoryTypes.includes("member")) baseConditions.push(isNull(memories.vaultId));
  if (category) baseConditions.push(eq(memories.category, category));
  if (noProject) baseConditions.push(isNull(memories.project));
  else if (project && params.includeUnprojected) baseConditions.push(or(eq(memories.project, project), isNull(memories.project))!);
  else if (project) baseConditions.push(eq(memories.project, project));
  if (params.excludeHandoffs) baseConditions.push(sql`${memories.kind} IS DISTINCT FROM 'handoff'`);
  if (params.excludeIds?.length) baseConditions.push(notInArray(memories.id, params.excludeIds));

  const columns = {
    id: memories.id,
    content: memories.content,
    category: memories.category,
    scope: memories.scope,
    project: memories.project,
    memoryType: memories.memoryType,
    rootId: memories.rootId,
    version: memories.version,
    client: memories.client,
    kind: memories.kind,
    createdAt: memories.createdAt,
  };

  const runVectorSearch = async (embedding: number[]) => {
    const distance = cosineDistance(memories.embedding, embedding);
    return db
      .select({ ...columns, distance: sql<number>`${distance}` })
      .from(memories)
      .where(and(...baseConditions, lt(distance, threshold)))
      .orderBy(asc(distance))
      .limit(branchLimit);
  };

  const runFtsSearch = async (queryText: string) => {
    const tsQuery = sql`plainto_tsquery('english', ${queryText})`;
    const tsRank = sql<number>`ts_rank(content_tsv, ${tsQuery})`;
    return db
      .select({ ...columns, rank: tsRank })
      .from(memories)
      .where(and(...baseConditions, sql`content_tsv @@ ${tsQuery}`))
      .orderBy(desc(tsRank))
      .limit(branchLimit);
  };

  const searchStart = performance.now();

  // Step 1: the original query. Full-text search doesn't need the embedding, so it runs while the embedding is
  // generated; for reranked searches a fast clarity check runs alongside too, and a vague query starts its rewrite
  // right away (the no-op catches only avoid unhandled rejections when an earlier await fails first).
  const owner = workspaceId ?? userId;
  const variantsAllowed = params.expandVariants ?? (rerank ? params.rewrite === "auto" : params.rewrite !== "off");
  const vagueQuery = rerank && variantsAllowed && params.expandVariants === undefined ? queryNeedsRewrite(query) : Promise.resolve(false);
  const earlyVariants = vagueQuery.then((vague) => (vague ? cachedQueryVariants(owner, query, timing) : null));
  earlyVariants.catch(() => undefined);
  const ftsPromise = runFtsSearch(query);
  ftsPromise.catch(() => undefined);
  const originalEmbedding = await cachedQueryEmbedding(owner, query, timing);
  const [originalResults, ftsResults] = await Promise.all([runVectorSearch(originalEmbedding), ftsPromise]);

  let validVariants: string[] = [];
  let variantResults: Array<typeof originalResults> = [];
  let ftsVariantResults: Array<typeof ftsResults> = [];
  let allResults = [originalResults, ftsResults];

  const sparse = new Set(allResults.flat().map((row) => row.id)).size < Math.min(limit, 3);
  const variants = !variantsAllowed
    ? null
    : ((await earlyVariants.catch(() => null)) ?? (sparse ? await cachedQueryVariants(owner, query, timing) : null));
  if (variants) {
    validVariants = [...new Set(variants.map((v) => v.trim()).filter((v) => v && v !== query.trim()))];
    // A variant whose embedding fails is skipped instead of failing the whole search.
    const variantEmbeddings = await Promise.all(
      validVariants.map((variant) => cachedQueryEmbedding(owner, variant, timing).catch(() => null)),
    );
    const searchVariants = () =>
      Promise.all([
        Promise.all(variantEmbeddings.filter((emb): emb is number[] => emb !== null).map((emb) => runVectorSearch(emb))),
        Promise.all(validVariants.map((variant) => runFtsSearch(variant))),
      ]);
    [variantResults, ftsVariantResults] = await (timing ? withTiming(timing, "db_search_variants", searchVariants) : searchVariants());
    allResults = [
      originalResults,
      ...variantResults,
      ftsResults,
      ...ftsVariantResults,
    ];
  }

  // Combine all results via Reciprocal Rank Fusion (RRF)
  const fusedScores = new Map<
    string,
    {
      score: number;
      row: {
        id: string;
        content: string;
        category: string | null;
        scope: string | null;
        project: string | null;
        memoryType: string;
        createdAt: Date;
        rootId: string | null;
        version: number;
        client: string | null;
        kind: string | null;
      };
    }
  >();
  const rrfK = 60;

  for (const resultSet of allResults) {
    resultSet.forEach((row, index) => {
      const rrfScore = 1 / (rrfK + index + 1);
      const existing = fusedScores.get(row.id);
      fusedScores.set(row.id, {
        score: (existing?.score ?? 0) + rrfScore,
        row: existing?.row ?? {
          id: row.id,
          content: row.content,
          category: row.category,
          scope: row.scope,
          project: row.project,
          memoryType: row.memoryType,
          createdAt: row.createdAt,
          rootId: row.rootId,
          version: row.version,
          client: row.client,
          kind: row.kind,
        },
      });
    });
  }

  // Apply feedback-based scoring multipliers
  const candidateIds = Array.from(fusedScores.keys());
  let feedbackMap = new Map<
    string,
    { helpful: number; not_helpful: number; outdated: number; wrong: number }
  >();

  if (candidateIds.length > 0) {
    const feedbackRows = await db
      .select({
        memoryId: memoryFeedback.memoryId,
        type: memoryFeedback.type,
        count: sql<number>`count(*)::int`,
      })
      .from(memoryFeedback)
      .where(
        and(
          sql`${memoryFeedback.memoryId} IN (${sql.join(
            candidateIds.map((id) => sql`${id}`),
            sql`, `,
          )})`,
          eq(memoryFeedback.userId, userId),
          sql`(${memoryFeedback.context} IS NULL OR ${memoryFeedback.context} NOT LIKE '%"correction":true%')`,
        ),
      )
      .groupBy(memoryFeedback.memoryId, memoryFeedback.type);

    for (const row of feedbackRows) {
      const existing = feedbackMap.get(row.memoryId) ?? {
        helpful: 0,
        not_helpful: 0,
        outdated: 0,
        wrong: 0,
      };
      const fbType = row.type as string;
      if (fbType === "helpful") existing.helpful = row.count;
      else if (fbType === "not_helpful") existing.not_helpful = row.count;
      else if (fbType === "outdated") existing.outdated = row.count;
      else if (fbType === "wrong") existing.wrong = row.count;
      feedbackMap.set(row.memoryId, existing);
    }
  }

  for (const [id, entry] of fusedScores) {
    const fb = feedbackMap.get(id);
    if (!fb) continue;

    let multiplier = 1.0;
    if (fb.wrong > 0) {
      multiplier = 0.3;
    } else if (fb.outdated > 0) {
      multiplier = 0.5;
    } else if (fb.not_helpful > fb.helpful) {
      multiplier = 0.7;
    } else if (fb.helpful > 0 && fb.not_helpful === 0) {
      multiplier = 1.1;
    }

    fusedScores.set(id, { ...entry, score: entry.score * multiplier });
  }

  const excluded = new Set(params.excludeIds ?? []);
  const ranked = Array.from(fusedScores.values())
    .filter((entry) => !excluded.has(entry.row.id))
    .sort((a, b) => b.score - a.score);
  const topScore = ranked.length > 0 ? ranked[0].score : 0;
  let merged: Array<{ row: (typeof ranked)[number]["row"]; score: number; relevance: number }> = ranked
    .slice(0, limit)
    .map((entry) => ({ ...entry, relevance: topScore > 0 ? Math.round((entry.score / topScore) * 100) / 100 : 0 }));
  let reranked = false;
  if (rerank && ranked.length > 0) {
    const pool = ranked.slice(0, Math.min(Math.max(limit, RERANK_CANDIDATES), MAX_RERANK_CANDIDATES));
    const score = async (): Promise<Array<{ score: number; best: number }>> => {
      if (params.rerankModel === "direct") {
        const r = await rerankDocuments({ query, documents: pool.map((entry) => entry.row.content), topN: pool.length });
        const byIndex = pool.map(() => ({ score: 0, best: 0 }));
        for (const x of r) byIndex[x.index].score = x.relevanceScore;
        return byIndex;
      }
      return rerankMemories({
        query,
        project: normalizeProjectName(params.projectHint) ?? project,
        candidates: pool.map(({ row }) => ({ content: row.content, project: row.project, category: row.category, createdAt: row.createdAt })),
      });
    };
    try {
      const scores = await (timing ? withTiming(timing, "rerank", score) : score());
      const minRelevance = params.minRelevance ?? MIN_RERANK_RELEVANCE;
      merged = pool
        // The user's own "wrong" / "outdated" / "not helpful" feedback still counts after reranking.
        .map((entry, index) => {
          const { score: relevance, best } = scores[index] ?? { score: 0, best: 0 };
          const penalty = feedbackPenalty(feedbackMap.get(entry.row.id));
          const order = (relevance + SEARCH_RANK_WEIGHT / (index + 1) + BEST_PICK_WEIGHT * best) * penalty;
          return { ...entry, rerankScore: relevance * penalty, order, index };
        })
        .sort((a, b) => b.order - a.order || a.index - b.index)
        .filter((entry) => entry.rerankScore >= minRelevance)
        .slice(0, limit)
        .map(({ index: _index, order: _order, rerankScore, ...entry }) => ({ ...entry, relevance: Math.round(rerankScore * 100) / 100 }));
      reranked = true;
    } catch (error) {
      logger.warn({ userId, errorMessage: error instanceof Error ? error.message : String(error) }, "memory rerank failed");
      // Automatic recall injects nothing rather than unranked guesses; explicit search keeps the fused order, minus
      // matches that only the loose reranker-stage vector net let in.
      if (params.onRerankFailure === "empty") merged = [];
      else if (params.threshold === undefined) {
        const strict = new Set([
          ...[originalResults, ...variantResults].flat().filter((row) => Number(row.distance) < SEARCH_THRESHOLD).map((row) => row.id),
          ...[ftsResults, ...ftsVariantResults].flat().map((row) => row.id),
        ]);
        const kept = ranked.filter((entry) => strict.has(entry.row.id)).slice(0, limit);
        const best = kept[0]?.score ?? 0;
        merged = kept.map((entry) => ({ ...entry, relevance: best > 0 ? Math.round((entry.score / best) * 100) / 100 : 0 }));
      }
    }
  }

  const searchDuration = Math.round(performance.now() - searchStart);

  const previousByRoot = await getPreviousVersions(
    merged.map(({ row }) => row),
    { userId: params.visibleUserId ?? userId, workspaceId },
  );

  const memoriesWithRelevance: MemoryWithRelevance[] = merged.map(
    ({ row, relevance }) => ({
      id: row.id,
      content: row.content,
      category: row.category as MemoryCategory | undefined,
      scope: row.scope ?? undefined,
      project: row.project ?? undefined,
      memoryType: row.memoryType as "user" | "document" | "company",
      relevance,
      createdAt: row.createdAt,
      ...(row.client ? { client: row.client } : {}),
      ...(row.kind === "handoff" ? { kind: "handoff" as const } : {}),
      ...(row.rootId && previousByRoot.get(row.rootId)?.length
        ? { previous: previousByRoot.get(row.rootId) }
        : {}),
    }),
  );

  logger.info(
    {
      userId,
      queryLength: query.length,
      variantCount: validVariants.length,
      totalQueries: validVariants.length + 1,
      scope,
      project,
      category,
      threshold,
      ftsResultsCount: ftsResults.length,
      ftsVariantResultsCount: ftsVariantResults.reduce(
        (sum, resultSet) => sum + resultSet.length,
        0,
      ),
      resultsCount: memoriesWithRelevance.length,
      topScore: topScore > 0 ? Math.round(topScore * 1000) / 1000 : undefined,
      reranked,
      searchDuration,
    },
    "memory search completed",
  );

  return {
    found: memoriesWithRelevance.length,
    memories: memoriesWithRelevance,
  };
}
const MAX_PREVIOUS_VERSIONS = 3;

/** Older versions (newest first) for memories that superseded something. */
async function getPreviousVersions(
  rows: Array<{ id: string; rootId: string | null; version: number }>,
  owner: { userId: string; workspaceId?: string },
): Promise<Map<string, MemoryVersionSummary[]>> {
  const versioned = rows.filter((row) => row.rootId && row.version > 1);
  const result = new Map<string, MemoryVersionSummary[]>();
  if (versioned.length === 0) return result;

  const rootIds = [...new Set(versioned.map((row) => row.rootId!))];
  const olderRows = await db
    .select({
      rootId: sql<string>`COALESCE(${memories.rootId}, ${memories.id})`,
      content: memories.content,
      createdAt: memories.createdAt,
      client: memories.client,
      version: memories.version,
    })
    .from(memories)
    .where(
      and(
        or(inArray(memories.rootId, rootIds), inArray(memories.id, rootIds)),
        eq(memories.isCurrent, false),
        isNull(memories.deletedAt),
        eq(memories.userId, owner.userId),
        owner.workspaceId
          ? eq(memories.workspaceId, owner.workspaceId)
          : isNull(memories.workspaceId),
      ),
    )
    .orderBy(desc(memories.version));

  for (const row of olderRows) {
    const list = result.get(row.rootId) ?? [];
    if (list.length >= MAX_PREVIOUS_VERSIONS) continue;
    list.push({
      // Older rows may predate redaction.
      content: redactSecrets(row.content).text,
      createdAt: row.createdAt,
      ...(row.client ? { client: row.client } : {}),
    });
    result.set(row.rootId, list);
  }
  return result;
}
