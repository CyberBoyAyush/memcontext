import { requireWorkspaceMember } from "./workspace.js";
import { resolveVaultForWorkspace } from "./subscription.js";
import { normalizeScope, normalizeProjectName } from "../utils/index.js";
import { db, memorySourceChunks, memoryEvidence, memorySources } from "../db/index.js";
import { and, eq, inArray, isNull, cosineDistance, lt, asc, sql, desc } from "drizzle-orm";
import { cachedQueryVariants, searchMemories, cachedQueryEmbedding } from "./memory.js";
import { rerankDocuments } from "../lib/openrouter.js";
import { logger } from "../lib/logger.js";
import { NO_PROJECT_FILTER_VALUE } from "./context-vault-shared.js";

const DOCUMENT_SEARCH_THRESHOLD = 0.75;
/** Up to this many chunks, a vault search starts its query rewrite right away. */
const SMALL_VAULT_CHUNKS = 10;
const CONTEXT_VAULT_RERANK_CANDIDATES = 30;

type SearchMode = "memories" | "documents" | "hybrid";

interface SearchContextVaultParams {
  userId: string;
  workspaceId: string;
  vaultId?: string;
  query: string;
  mode: SearchMode;
  scope?: string;
  scopes?: string[];
  project?: string;
  limit: number;
}

interface ChunkSearchRow {
  id: string;
  sourceId: string;
  content: string;
  contextualContent: string;
  sectionPath: string | null;
  scope: string | null;
  project: string | null;
  chunkIndex: number;
  createdAt: Date;
  title: string | null;
  sourceType: string;
}

interface ContextVaultChunkResult {
  id: string;
  sourceId: string;
  title: string | null;
  sourceType: string;
  sectionPath: string | null;
  scope: string | null;
  project: string | null;
  chunkIndex: number;
  content: string;
  contextualContent: string;
  relevance: number;
  createdAt: Date;
}

export async function searchContextVault(params: SearchContextVaultParams) {
  await requireWorkspaceMember(params.userId, params.workspaceId);
  const vaultId = await resolveVaultForWorkspace(
    params.workspaceId,
    params.vaultId,
  );

  const scope = normalizeScope(params.scope);
  const scopes = params.scopes
    ?.map((value) => normalizeScope(value))
    .filter((value): value is string => !!value);
  // A small vault rarely has enough close matches, so the query is almost always rewritten: start that now instead of
  // after the first results. Both branches share the call.
  const firstChunks = await db
    .select({ id: memorySourceChunks.id })
    .from(memorySourceChunks)
    .where(and(eq(memorySourceChunks.workspaceId, params.workspaceId), eq(memorySourceChunks.vaultId, vaultId)))
    .limit(SMALL_VAULT_CHUNKS + 1);
  if (firstChunks.length <= SMALL_VAULT_CHUNKS) {
    cachedQueryVariants(params.workspaceId, params.query).catch(() => undefined);
  }
  // Documents and memories are independent: searched in parallel (they share one cached query embedding).
  const chunksPromise =
    params.mode === "memories"
      ? Promise.resolve([])
      : searchContextVaultChunks({
          workspaceId: params.workspaceId,
          vaultId,
          query: params.query,
          scope,
          scopes,
          project: params.project,
          limit: params.limit,
        });

  const memoriesPromise =
    params.mode === "documents"
      ? Promise.resolve([])
      : searchMemories({
          userId: params.userId,
          workspaceId: params.workspaceId,
          vaultId,
          query: params.query,
          limit: params.limit,
          scope,
          scopes,
          project: params.project,
          memoryTypes: ["document", "company"],
        }).then((r) => r.memories);
  memoriesPromise.catch(() => undefined);
  const [chunks, memoryRows] = await Promise.all([chunksPromise, memoriesPromise]);
  const memoryEvidenceRows =
    memoryRows.length === 0
      ? []
      : await db
          .select({
            memoryId: memoryEvidence.memoryId,
            sourceId: memoryEvidence.sourceId,
            chunkId: memoryEvidence.chunkId,
            quote: memoryEvidence.quote,
            confidence: memoryEvidence.confidence,
            title: memorySources.title,
            sectionPath: memorySourceChunks.sectionPath,
            chunkIndex: memorySourceChunks.chunkIndex,
          })
          .from(memoryEvidence)
          .innerJoin(
            memorySources,
            eq(memoryEvidence.sourceId, memorySources.id),
          )
          .innerJoin(
            memorySourceChunks,
            eq(memoryEvidence.chunkId, memorySourceChunks.id),
          )
          .where(
            and(
              eq(memoryEvidence.workspaceId, params.workspaceId),
              eq(memoryEvidence.vaultId, vaultId),
              eq(memorySources.workspaceId, params.workspaceId),
              eq(memorySources.vaultId, vaultId),
              eq(memorySourceChunks.workspaceId, params.workspaceId),
              eq(memorySourceChunks.vaultId, vaultId),
              eq(memorySources.status, "completed"),
              inArray(
                memoryEvidence.memoryId,
                memoryRows.map((memory) => memory.id),
              ),
            ),
          );
  const evidenceByMemoryId = new Map<string, typeof memoryEvidenceRows>();
  for (const evidence of memoryEvidenceRows) {
    evidenceByMemoryId.set(evidence.memoryId, [
      ...(evidenceByMemoryId.get(evidence.memoryId) ?? []),
      evidence,
    ]);
  }
  const searchableMemoryRows = memoryRows.filter(
    (memory) =>
      memory.memoryType === "company" || evidenceByMemoryId.has(memory.id),
  );

  return {
    mode: params.mode,
    found: chunks.length + searchableMemoryRows.length,
    chunks,
    memories: searchableMemoryRows.map((memory) => ({
      ...memory,
      evidence: evidenceByMemoryId.get(memory.id) ?? [],
    })),
  };
}

function normalizeSearchText(value: string | null | undefined) {
  return (value ?? "").toLowerCase();
}

function getSearchTerms(query: string) {
  const stopWords = new Set([
    "about",
    "after",
    "does",
    "from",
    "have",
    "into",
    "says",
    "that",
    "the",
    "this",
    "what",
    "when",
    "where",
    "which",
    "with",
  ]);

  return Array.from(
    new Set(
      query
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((term) => term.length > 2 && !stopWords.has(term)),
    ),
  );
}

function getRequestedSectionNumbers(query: string) {
  const matches = query
    .toLowerCase()
    .matchAll(/\b(?:section|clause|article)\s+(\d+(?:\.\d+)*)\b/g);
  return Array.from(matches, (match) => match[1]);
}

function getDocumentChunkBoost(
  query: string,
  row: Pick<ChunkSearchRow, "content" | "sectionPath" | "title">,
) {
  const content = normalizeSearchText(row.content);
  const sectionPath = normalizeSearchText(row.sectionPath);
  const title = normalizeSearchText(row.title);
  const terms = getSearchTerms(query);
  const sectionNumbers = getRequestedSectionNumbers(query);
  let boost = 0;

  for (const sectionNumber of sectionNumbers) {
    const escapedSection = sectionNumber.replace(/\./g, "\\.");
    const sectionPattern = new RegExp(`(^|[^0-9])${escapedSection}(\\.|\\b)`);
    if (sectionPattern.test(sectionPath)) boost += 0.02;
    if (sectionPattern.test(content)) boost += 0.01;
  }

  if (terms.length > 0) {
    const sectionMatches = terms.filter((term) =>
      sectionPath.includes(term),
    ).length;
    const contentMatches = terms.filter((term) =>
      content.includes(term),
    ).length;
    const titleMatches = terms.filter((term) => title.includes(term)).length;

    boost += Math.min(0.025, sectionMatches * 0.008);
    boost += Math.min(0.01, titleMatches * 0.004);
    boost += Math.min(0.02, (contentMatches / terms.length) * 0.02);
  }

  const meaningfulQuery = terms.join(" ");
  if (meaningfulQuery.length > 8 && content.includes(meaningfulQuery)) {
    boost += 0.015;
  }

  return Math.min(boost, 0.06);
}

function getDocumentChunkQueryCoverage(
  query: string,
  chunk: Pick<ContextVaultChunkResult, "content" | "sectionPath" | "title">,
) {
  const terms = getSearchTerms(query);
  if (terms.length === 0) return 0;

  const searchableText = [chunk.title, chunk.sectionPath, chunk.content]
    .map((value) => normalizeSearchText(value))
    .join(" ");
  const searchableTerms = new Set(searchableText.split(" ").filter(Boolean));
  const matchedTerms = terms.filter((term) => searchableTerms.has(term));

  return matchedTerms.length / terms.length;
}

function shouldRerankContextVaultChunks(
  query: string,
  candidates: ContextVaultChunkResult[],
  limit: number,
) {
  if (candidates.length <= 1) return false;
  const minimumRerankCandidates = Math.min(
    Math.max(10, limit * 2),
    Math.max(limit, CONTEXT_VAULT_RERANK_CANDIDATES),
  );
  if (candidates.length < minimumRerankCandidates) return false;

  const topCandidate = candidates[0];
  if (!topCandidate) return false;

  return getDocumentChunkQueryCoverage(query, topCandidate) < 0.55;
}

function shouldExpandContextVaultQuery(
  candidates: ContextVaultChunkResult[],
  limit: number,
) {
  return candidates.length < Math.min(limit, 3);
}

async function searchContextVaultChunks(params: {
  workspaceId: string;
  vaultId: string;
  query: string;
  scope?: string;
  scopes?: string[];
  project?: string;
  limit: number;
}) {
  const noProject = params.project === NO_PROJECT_FILTER_VALUE;
  const project = noProject ? undefined : normalizeProjectName(params.project);
  const baseChunkConditions = [
    eq(memorySourceChunks.workspaceId, params.workspaceId),
    eq(memorySourceChunks.vaultId, params.vaultId),
    // `scope` is the isolation boundary: `scopes` never widens it.
    params.scope
      ? eq(memorySourceChunks.scope, params.scope)
      : params.scopes && params.scopes.length > 0
        ? inArray(memorySourceChunks.scope, params.scopes)
        : isNull(memorySourceChunks.scope),
  ];
  if (noProject) {
    baseChunkConditions.push(isNull(memorySourceChunks.project));
  } else if (project) {
    baseChunkConditions.push(eq(memorySourceChunks.project, project));
  }

  const runVectorSearch = async () => {
    const queryEmbedding = await cachedQueryEmbedding(params.workspaceId, params.query);
    const distance = cosineDistance(memorySourceChunks.embedding, queryEmbedding);
    return db
      .select({
        id: memorySourceChunks.id,
        sourceId: memorySourceChunks.sourceId,
        content: memorySourceChunks.content,
        contextualContent: memorySourceChunks.contextualContent,
        sectionPath: memorySourceChunks.sectionPath,
        scope: memorySourceChunks.scope,
        project: memorySourceChunks.project,
        chunkIndex: memorySourceChunks.chunkIndex,
        createdAt: memorySourceChunks.createdAt,
        title: memorySources.title,
        sourceType: memorySources.sourceType,
        distance,
      })
      .from(memorySourceChunks)
      .innerJoin(memorySources, eq(memorySourceChunks.sourceId, memorySources.id))
      .where(
        and(
          ...baseChunkConditions,
          eq(memorySources.status, "completed"),
          lt(distance, DOCUMENT_SEARCH_THRESHOLD),
        ),
      )
      .orderBy(asc(distance))
      .limit(Math.max(params.limit * 8, 40));
  };

  const runFtsSearch = (queryText: string) => {
    const rank = sql<number>`ts_rank_cd(memory_source_chunks_content_tsv, websearch_to_tsquery('english', ${queryText}))`;
    return db
      .select({
        id: memorySourceChunks.id,
        sourceId: memorySourceChunks.sourceId,
        content: memorySourceChunks.content,
        contextualContent: memorySourceChunks.contextualContent,
        sectionPath: memorySourceChunks.sectionPath,
        scope: memorySourceChunks.scope,
        project: memorySourceChunks.project,
        chunkIndex: memorySourceChunks.chunkIndex,
        createdAt: memorySourceChunks.createdAt,
        title: memorySources.title,
        sourceType: memorySources.sourceType,
        rank,
      })
      .from(memorySourceChunks)
      .innerJoin(
        memorySources,
        eq(memorySourceChunks.sourceId, memorySources.id),
      )
      .where(
        and(
          ...baseChunkConditions,
          eq(memorySources.status, "completed"),
          sql`memory_source_chunks_content_tsv @@ websearch_to_tsquery('english', ${queryText})`,
        ),
      )
      .orderBy(desc(rank))
      .limit(Math.max(params.limit * 8, 40));
  };

  const buildCandidates = (ftsResultSets: ChunkSearchRow[][]) => {
    const fusedChunks = new Map<
      string,
      { score: number; row: ChunkSearchRow }
    >();
    const rrfK = 60;
    for (const resultSet of [vectorRows, ...ftsResultSets]) {
      resultSet.forEach((row, index) => {
        const existing = fusedChunks.get(row.id);
        fusedChunks.set(row.id, {
          score: (existing?.score ?? 0) + 1 / (rrfK + index + 1),
          row: existing?.row ?? row,
        });
      });
    }

    return Array.from(fusedChunks.values())
      .map((candidate) => ({
        ...candidate,
        score:
          candidate.score + getDocumentChunkBoost(params.query, candidate.row),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.max(params.limit, CONTEXT_VAULT_RERANK_CANDIDATES))
      .map(({ row, score }) => ({
        id: row.id,
        sourceId: row.sourceId,
        title: row.title,
        sourceType: row.sourceType,
        sectionPath: row.sectionPath,
        scope: row.scope,
        project: row.project,
        chunkIndex: row.chunkIndex,
        content: row.content,
        contextualContent: row.contextualContent,
        relevance: Math.round(score * 1000) / 1000,
        createdAt: row.createdAt,
      }));
  };

  const vectorPromise = runVectorSearch();
  vectorPromise.catch(() => undefined);
  const [vectorRows, originalFtsResults] = await Promise.all([vectorPromise, runFtsSearch(params.query)]);
  let ftsResultSets = [originalFtsResults];
  let candidates = buildCandidates(ftsResultSets);

  if (shouldExpandContextVaultQuery(candidates, params.limit)) {
    const originalTopCoverage = candidates[0]
      ? getDocumentChunkQueryCoverage(params.query, candidates[0])
      : 0;
    const queryVariants = await cachedQueryVariants(params.workspaceId, params.query);
    const validVariants = queryVariants.filter(
      (variant) => variant && variant.trim().length > 0,
    );
    const variantFtsResults = await Promise.all(
      validVariants.map((variant) => runFtsSearch(variant)),
    );
    ftsResultSets = [originalFtsResults, ...variantFtsResults];
    const expandedCandidates = buildCandidates(ftsResultSets);
    const expandedTopCoverage = expandedCandidates[0]
      ? getDocumentChunkQueryCoverage(params.query, expandedCandidates[0])
      : 0;

    if (expandedTopCoverage >= originalTopCoverage) {
      candidates = expandedCandidates;
    }
  }

  return rerankContextVaultChunks(params.query, candidates, params.limit);
}

async function rerankContextVaultChunks(
  query: string,
  candidates: ContextVaultChunkResult[],
  limit: number,
) {
  if (!shouldRerankContextVaultChunks(query, candidates, limit)) {
    return candidates.slice(0, limit);
  }

  try {
    const reranked = await rerankDocuments({
      query,
      topN: limit,
      documents: candidates.map((candidate) =>
        [
          candidate.title ? `Document: ${candidate.title}` : undefined,
          candidate.sectionPath
            ? `Section: ${candidate.sectionPath}`
            : undefined,
          candidate.content,
        ]
          .filter(Boolean)
          .join("\n"),
      ),
    });

    if (reranked.length === 0) return candidates.slice(0, limit);

    const ordered = reranked
      .map((result) => {
        const candidate = candidates[result.index];
        if (!candidate) return null;
        return {
          ...candidate,
          relevance: Math.round(result.relevanceScore * 1000) / 1000,
        };
      })
      .filter((candidate): candidate is ContextVaultChunkResult => !!candidate);

    return ordered.slice(0, limit);
  } catch (error) {
    logger.warn(
      {
        errorMessage: error instanceof Error ? error.message : String(error),
        candidateCount: candidates.length,
      },
      "context vault rerank failed; falling back to RRF order",
    );
    return candidates.slice(0, limit);
  }
}
