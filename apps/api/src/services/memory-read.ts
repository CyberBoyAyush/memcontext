import type { MemoryCategory, MemoryGraphLinkType, MemoryGraphLink, MemoryGraphResponse, MemoryGraphNode, Memory, MemorySource, MemoryProfile, MemoryHistoryResponse } from "@memcontext/types";
import { normalizeScope, normalizeProjectName } from "../utils/index.js";
import { db, memories, memoryRelations } from "../db/index.js";
import { and, eq, isNull, desc, or, inArray, sql, like, ilike, asc } from "drizzle-orm";
import { logger } from "../lib/logger.js";
import { getOrCreateDefaultWorkspace } from "./subscription.js";
import { NO_PROJECT_FILTER_VALUE } from "./memory-shared.js";

interface ListMemoriesParams {
  userId: string;
  workspaceId: string;
  visibleUserId?: string;
  limit?: number;
  offset?: number;
  category?: MemoryCategory;
  categories?: MemoryCategory[];
  scope?: string;
  project?: string;
  projects?: string[];
  search?: string;
  sort?: "asc" | "desc";
  ingestSessionId?: string;
}

interface ListMemoriesResult {
  memories: Array<{
    id: string;
    content: string;
    category: string | null;
    scope: string | null;
    project: string | null;
    source: string;
    client: string | null;
    ingestSessionId: string | null;
    createdAt: Date;
  }>;
  total: number;
  hasMore: boolean;
}

function buildGraphLabel(content: string): string {
  const normalized = content.replace(/\s+/g, " ").trim();
  if (normalized.length <= 56) {
    return normalized;
  }

  return `${normalized.slice(0, 53).trimEnd()}...`;
}

function buildGraphPairKey(source: string, target: string): string {
  return [source, target].sort().join(":");
}

function buildGraphLinkKey(
  source: string,
  target: string,
  type: MemoryGraphLinkType,
): string {
  return `${buildGraphPairKey(source, target)}:${type}`;
}

function addGroupedDerivedLinks(
  groups: Map<string, Array<{ id: string; createdAt: Date }>>,
  type: Extract<
    MemoryGraphLinkType,
    "shared-root" | "shared-project" | "shared-category"
  >,
  links: MemoryGraphLink[],
  existingLinkKeys: Set<string>,
): number {
  let added = 0;

  for (const nodes of groups.values()) {
    if (nodes.length < 2) {
      continue;
    }

    const sortedNodes = [...nodes].sort(
      (left, right) => right.createdAt.getTime() - left.createdAt.getTime(),
    );

    for (let index = 1; index < sortedNodes.length; index += 1) {
      const source = sortedNodes[index - 1];
      const target = sortedNodes[index];
      const linkKey = buildGraphLinkKey(source.id, target.id, type);

      if (existingLinkKeys.has(linkKey)) {
        continue;
      }

      existingLinkKeys.add(linkKey);
      links.push({
        id: `${type}:${source.id}:${target.id}`,
        source: source.id,
        target: target.id,
        type,
        strength: null,
        derived: true,
      });
      added += 1;
    }
  }

  return added;
}

export async function getMemoryGraph(
  _userId: string,
  workspaceId: string,
  scope?: string,
  visibleUserId?: string,
): Promise<MemoryGraphResponse> {
  const normalizedScope = normalizeScope(scope);
  const memoryRows = await db
    .select({
      id: memories.id,
      content: memories.content,
      category: memories.category,
      scope: memories.scope,
      project: memories.project,
      rootId: memories.rootId,
      createdAt: memories.createdAt,
    })
    .from(memories)
    .where(
      and(
        eq(memories.workspaceId, workspaceId),
        isNull(memories.vaultId),
        eq(memories.memoryType, "member"),
        eq(memories.isCurrent, true),
        isNull(memories.deletedAt),
        normalizedScope
          ? eq(memories.scope, normalizedScope)
          : isNull(memories.scope),
        ...(visibleUserId ? [eq(memories.userId, visibleUserId)] : []),
      ),
    )
    .orderBy(desc(memories.createdAt));

  if (memoryRows.length === 0) {
    return {
      nodes: [],
      links: [],
      meta: {
        totalNodes: 0,
        totalLinks: 0,
        relationLinks: 0,
        derivedLinks: 0,
      },
    };
  }

  const memoryIds = memoryRows.map((memory) => memory.id);
  const memoryIdSet = new Set(memoryIds);
  const relationRows = await db
    .select({
      source: memoryRelations.sourceId,
      target: memoryRelations.targetId,
      type: memoryRelations.relationType,
      strength: memoryRelations.strength,
    })
    .from(memoryRelations)
    .where(
      or(
        inArray(memoryRelations.sourceId, memoryIds),
        inArray(memoryRelations.targetId, memoryIds),
      ),
    );

  const links: MemoryGraphLink[] = [];
  const degreeById = new Map<string, number>(memoryIds.map((id) => [id, 0]));
  const existingLinkKeys = new Set<string>();

  let realRelationLinks = 0;
  for (const relation of relationRows) {
    // Skip dangling edges where one side no longer belongs to this user's current memories.
    if (
      !memoryIdSet.has(relation.source) ||
      !memoryIdSet.has(relation.target)
    ) {
      continue;
    }

    existingLinkKeys.add(
      buildGraphLinkKey(
        relation.source,
        relation.target,
        relation.type as MemoryGraphLinkType,
      ),
    );
    links.push({
      id: `relation:${relation.source}:${relation.target}:${relation.type}`,
      source: relation.source,
      target: relation.target,
      type: relation.type as MemoryGraphLinkType,
      strength: relation.strength,
      derived: false,
    });
    degreeById.set(relation.source, (degreeById.get(relation.source) ?? 0) + 1);
    degreeById.set(relation.target, (degreeById.get(relation.target) ?? 0) + 1);
    realRelationLinks += 1;
  }

  const rootGroups = new Map<string, Array<{ id: string; createdAt: Date }>>();
  const projectGroups = new Map<
    string,
    Array<{ id: string; createdAt: Date }>
  >();
  const categoryGroups = new Map<
    string,
    Array<{ id: string; createdAt: Date }>
  >();

  for (const memory of memoryRows) {
    const nodeRef = { id: memory.id, createdAt: memory.createdAt };

    // rootId falls back to the memory's own id so the root of a version chain
    // still groups with its own versions. The result is always a UUID, so no
    // truthiness check is needed.
    const rootGroupKey = memory.rootId ?? memory.id;
    const group = rootGroups.get(rootGroupKey) ?? [];
    group.push(nodeRef);
    rootGroups.set(rootGroupKey, group);

    if (memory.project) {
      const group = projectGroups.get(memory.project) ?? [];
      group.push(nodeRef);
      projectGroups.set(memory.project, group);
    }

    if (memory.category) {
      const group = categoryGroups.get(memory.category) ?? [];
      group.push(nodeRef);
      categoryGroups.set(memory.category, group);
    }
  }

  const derivedLinks =
    addGroupedDerivedLinks(rootGroups, "shared-root", links, existingLinkKeys) +
    addGroupedDerivedLinks(
      projectGroups,
      "shared-project",
      links,
      existingLinkKeys,
    ) +
    addGroupedDerivedLinks(
      categoryGroups,
      "shared-category",
      links,
      existingLinkKeys,
    );

  for (const link of links) {
    if (!link.derived) {
      continue;
    }

    degreeById.set(link.source, (degreeById.get(link.source) ?? 0) + 1);
    degreeById.set(link.target, (degreeById.get(link.target) ?? 0) + 1);
  }

  const nodes: MemoryGraphNode[] = memoryRows.map((memory) => ({
    id: memory.id,
    label: buildGraphLabel(memory.content),
    content: memory.content,
    category: memory.category as MemoryCategory | null,
    scope: memory.scope,
    project: memory.project,
    rootId: memory.rootId,
    createdAt: memory.createdAt.toISOString(),
    degree: degreeById.get(memory.id) ?? 0,
  }));

  return {
    nodes,
    links,
    meta: {
      totalNodes: nodes.length,
      totalLinks: links.length,
      relationLinks: realRelationLinks,
      derivedLinks,
    },
  };
}

export async function listMemories(
  params: ListMemoriesParams,
): Promise<ListMemoriesResult> {
  const {
    workspaceId,
    limit = 20,
    offset = 0,
    category,
    categories,
    scope: rawScope,
    projects,
    search,
    sort = "desc",
  } = params;
  const scope = normalizeScope(rawScope);
  const rawProject = params.project;
  const project = normalizeProjectName(rawProject);
  const start = performance.now();

  const conditions = [
    eq(memories.workspaceId, workspaceId),
    isNull(memories.vaultId),
    eq(memories.memoryType, "member"),
    eq(memories.isCurrent, true),
    isNull(memories.deletedAt),
    scope ? eq(memories.scope, scope) : isNull(memories.scope),
  ];
  if (params.visibleUserId) {
    conditions.push(eq(memories.userId, params.visibleUserId));
  }

  // Multi-value category filter
  const effectiveCategories = categories ?? (category ? [category] : undefined);
  if (effectiveCategories && effectiveCategories.length > 0) {
    if (effectiveCategories.length === 1) {
      conditions.push(eq(memories.category, effectiveCategories[0]));
    } else {
      conditions.push(
        sql`${memories.category} IN (${sql.join(
          effectiveCategories.map((c) => sql`${c}`),
          sql`, `,
        )})`,
      );
    }
  }

  // Multi-value project filter (supports dashboard's reserved no-project token)
  if (projects && projects.length > 0) {
    const hasGlobal = projects.includes(NO_PROJECT_FILTER_VALUE);
    const namedProjects = projects
      .filter((p) => p !== NO_PROJECT_FILTER_VALUE)
      .map((p) => normalizeProjectName(p))
      .filter((p): p is string => p !== undefined);

    if (hasGlobal && namedProjects.length === 0) {
      conditions.push(isNull(memories.project));
    } else if (!hasGlobal && namedProjects.length > 0) {
      if (namedProjects.length === 1) {
        conditions.push(eq(memories.project, namedProjects[0]));
      } else {
        conditions.push(
          sql`${memories.project} IN (${sql.join(
            namedProjects.map((p) => sql`${p}`),
            sql`, `,
          )})`,
        );
      }
    } else if (hasGlobal && namedProjects.length > 0) {
      // No project OR specific projects
      conditions.push(
        sql`(${memories.project} IS NULL OR ${memories.project} IN (${sql.join(
          namedProjects.map((p) => sql`${p}`),
          sql`, `,
        )}))`,
      );
    }
  } else if (rawProject === NO_PROJECT_FILTER_VALUE) {
    conditions.push(isNull(memories.project));
  } else if (project) {
    const escapedProject = project
      .replace(/\\/g, "\\\\")
      .replace(/%/g, "\\%")
      .replace(/_/g, "\\_");
    conditions.push(like(memories.project, `%${escapedProject}%`));
  }

  if (params.ingestSessionId) {
    conditions.push(eq(memories.ingestSessionId, params.ingestSessionId));
  }

  if (search) {
    const escapedSearch = search
      .replace(/\\/g, "\\\\")
      .replace(/%/g, "\\%")
      .replace(/_/g, "\\_");
    conditions.push(ilike(memories.content, `%${escapedSearch}%`));
  }

  const [results, countResult] = await Promise.all([
    db
      .select({
        id: memories.id,
        content: memories.content,
        category: memories.category,
        scope: memories.scope,
        project: memories.project,
        source: memories.source,
        validFrom: memories.validFrom,
        validUntil: memories.validUntil,
        version: memories.version,
        client: memories.client,
        ingestSessionId: memories.ingestSessionId,
        createdAt: memories.createdAt,
      })
      .from(memories)
      .where(and(...conditions))
      .orderBy(
        sort === "asc" ? asc(memories.createdAt) : desc(memories.createdAt),
        sort === "asc" ? asc(memories.id) : desc(memories.id),
      )
      .limit(limit)
      .offset(offset),

    db
      .select({ count: sql<number>`count(*)::int` })
      .from(memories)
      .where(and(...conditions)),
  ]);

  const total = countResult[0]?.count ?? 0;
  const duration = Math.round(performance.now() - start);

  logger.debug(
    {
      userId: params.userId,
      limit,
      offset,
      categories: effectiveCategories,
      scope,
      projects,
      project,
      searchLength: search?.length,
      found: results.length,
      total,
      duration,
    },
    "memories listed",
  );

  return {
    memories: results,
    total,
    hasMore: offset + results.length < total,
  };
}

export async function getMemory(
  userId: string,
  memoryId: string,
  scope?: string,
  workspaceId?: string,
  visibleUserId?: string,
): Promise<Memory | null> {
  const resolvedWorkspaceId =
    workspaceId ?? (await getOrCreateDefaultWorkspace(userId));
  const normalizedScope = normalizeScope(scope);
  const [memory] = await db
    .select()
    .from(memories)
    .where(
      and(
        eq(memories.id, memoryId),
        eq(memories.workspaceId, resolvedWorkspaceId),
        isNull(memories.vaultId),
        eq(memories.memoryType, "member"),
        isNull(memories.deletedAt),
        normalizedScope
          ? eq(memories.scope, normalizedScope)
          : isNull(memories.scope),
        ...(visibleUserId ? [eq(memories.userId, visibleUserId)] : []),
      ),
    );

  if (!memory) {
    return null;
  }

  return {
    id: memory.id,
    userId: memory.userId,
    scope: memory.scope ?? undefined,
    content: memory.content,
    category: (memory.category as MemoryCategory | null) ?? undefined,
    project: memory.project ?? undefined,
    source: memory.source as MemorySource,
    isCurrent: memory.isCurrent,
    supersedesId: memory.supersedesId ?? undefined,
    rootId: memory.rootId ?? undefined,
    version: memory.version,
    deletedAt: memory.deletedAt ?? undefined,
    validFrom: memory.validFrom ?? undefined,
    validUntil: memory.validUntil ?? undefined,
    createdAt: memory.createdAt,
  };
}

export async function getMemoryProfile(
  _userId: string,
  workspaceId: string,
  project?: string,
  scope?: string,
  visibleUserId?: string,
): Promise<MemoryProfile> {
  const normalizedProject = normalizeProjectName(project);
  const normalizedScope = normalizeScope(scope);

  const staticConditions = [
    eq(memories.workspaceId, workspaceId),
    isNull(memories.vaultId),
    eq(memories.memoryType, "member"),
    eq(memories.isCurrent, true),
    isNull(memories.deletedAt),
    normalizedScope
      ? eq(memories.scope, normalizedScope)
      : isNull(memories.scope),
    sql`${memories.category} IN ('preference', 'fact')`,
    sql`${memories.createdAt} < NOW() - INTERVAL '7 days'`,
    sql`(${memories.validUntil} IS NULL OR ${memories.validUntil} > NOW())`,
  ];

  if (normalizedProject) {
    staticConditions.push(eq(memories.project, normalizedProject));
  }
  if (visibleUserId) {
    staticConditions.push(eq(memories.userId, visibleUserId));
  }

  const dynamicConditions = [
    eq(memories.workspaceId, workspaceId),
    isNull(memories.vaultId),
    eq(memories.memoryType, "member"),
    eq(memories.isCurrent, true),
    isNull(memories.deletedAt),
    normalizedScope
      ? eq(memories.scope, normalizedScope)
      : isNull(memories.scope),
    sql`${memories.createdAt} > NOW() - INTERVAL '14 days'`,
    sql`(${memories.validUntil} IS NULL OR ${memories.validUntil} > NOW())`,
  ];

  if (normalizedProject) {
    dynamicConditions.push(eq(memories.project, normalizedProject));
  }
  if (visibleUserId) {
    dynamicConditions.push(eq(memories.userId, visibleUserId));
  }

  const [staticMemories, dynamicMemories] = await Promise.all([
    db
      .select({ content: memories.content })
      .from(memories)
      .where(and(...staticConditions))
      .orderBy(asc(memories.createdAt))
      .limit(15),
    db
      .select({ content: memories.content })
      .from(memories)
      .where(and(...dynamicConditions))
      .orderBy(desc(memories.createdAt))
      .limit(10),
  ]);

  return {
    static: staticMemories.map((memory) => memory.content),
    dynamic: dynamicMemories.map((memory) => memory.content),
  };
}

export async function getMemoryHistory(
  userId: string,
  workspaceId: string,
  memoryId: string,
  scope?: string,
  visibleUserId?: string,
): Promise<MemoryHistoryResponse | null> {
  const normalizedScope = normalizeScope(scope);
  const memory = await getMemory(
    userId,
    memoryId,
    normalizedScope,
    workspaceId,
    visibleUserId,
  );
  if (!memory) {
    return null;
  }

  const rootId = memory.rootId ?? memory.id;
  const rows = await db
    .select()
    .from(memories)
    .where(
      and(
        eq(memories.workspaceId, workspaceId),
        isNull(memories.vaultId),
        eq(memories.memoryType, "member"),
        isNull(memories.deletedAt),
        normalizedScope
          ? eq(memories.scope, normalizedScope)
          : isNull(memories.scope),
        sql`(${memories.rootId} = ${rootId} OR ${memories.id} = ${rootId})`,
        ...(visibleUserId ? [eq(memories.userId, visibleUserId)] : []),
      ),
    )
    .orderBy(desc(memories.version), desc(memories.createdAt));

  const allVersions: Memory[] = rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    scope: row.scope ?? undefined,
    content: row.content,
    category: (row.category as MemoryCategory | null) ?? undefined,
    project: row.project ?? undefined,
    source: row.source as MemorySource,
    isCurrent: row.isCurrent,
    supersedesId: row.supersedesId ?? undefined,
    rootId: row.rootId ?? undefined,
    version: row.version,
    deletedAt: row.deletedAt ?? undefined,
    validFrom: row.validFrom ?? undefined,
    validUntil: row.validUntil ?? undefined,
    createdAt: row.createdAt,
  }));

  const current = allVersions.find((row) => row.isCurrent) ?? allVersions[0];

  return {
    current,
    history: allVersions.filter((row) => row.id !== current.id),
  };
}
