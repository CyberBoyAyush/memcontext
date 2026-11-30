import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type {
  IngestSession,
  IngestSessionDetailResponse,
  IngestSessionStatus,
  ListIngestSessionsResponse,
} from "@memcontext/types";
import { db, ingestSessions, memories } from "../db/index.js";
import { normalizeProjectName, normalizeScope } from "../utils/index.js";

interface SessionOwner {
  userId: string;
  workspaceId: string;
  scope?: string;
}

// Table-qualified raw SQL: drizzle renders bare column names inside correlated subqueries.
const memoryCount = sql<number>`(
  select count(*)::int from memories m
  where m.ingest_session_id = "ingest_sessions"."id" and m.is_current = true and m.deleted_at is null
)`;

const jobCount = (status: "pending" | "processing" | "completed" | "failed") => sql<number>`(
  select count(*)::int from memory_sources ms
  where ms.ingest_session_id = "ingest_sessions"."id" and ms.status = ${status}
)`;

const sessionColumns = {
  id: ingestSessions.id,
  sessionKey: ingestSessions.sessionKey,
  client: ingestSessions.client,
  project: ingestSessions.project,
  source: ingestSessions.source,
  chunksQueued: ingestSessions.chunksQueued,
  chunksSkipped: ingestSessions.chunksSkipped,
  chunksDeferred: ingestSessions.chunksDeferred,
  finalReceived: ingestSessions.finalReceived,
  firstSeenAt: ingestSessions.firstSeenAt,
  lastSeenAt: ingestSessions.lastSeenAt,
  memoryCount,
  pending: jobCount("pending"),
  processing: jobCount("processing"),
  completed: jobCount("completed"),
  failed: jobCount("failed"),
};

const selectSessions = () => db.select(sessionColumns).from(ingestSessions);
type SessionRow = Awaited<ReturnType<typeof selectSessions>>[number];

function toSession(row: SessionRow): IngestSession {
  const jobs = {
    pending: row.pending,
    processing: row.processing,
    completed: row.completed,
    failed: row.failed,
  };
  let status: IngestSessionStatus = "synced";
  if (jobs.pending + jobs.processing > 0) status = "processing";
  else if (row.chunksDeferred > 0) status = "deferred";
  else if (jobs.failed > 0) status = "failed";
  return {
    id: row.id,
    sessionKey: row.sessionKey,
    client: row.client,
    project: row.project,
    source: row.source,
    chunksQueued: row.chunksQueued,
    chunksSkipped: row.chunksSkipped,
    chunksDeferred: row.chunksDeferred,
    finalReceived: row.finalReceived,
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    memoryCount: row.memoryCount,
    jobs,
    status,
  };
}

function ownerConditions(owner: SessionOwner) {
  return [
    eq(ingestSessions.workspaceId, owner.workspaceId),
    eq(ingestSessions.userId, owner.userId),
    eq(ingestSessions.scope, normalizeScope(owner.scope) ?? ""),
  ];
}

export async function listIngestSessions(
  params: SessionOwner & { client?: string; project?: string; limit?: number; offset?: number },
): Promise<ListIngestSessionsResponse> {
  const conditions = ownerConditions(params);
  if (params.client) conditions.push(eq(ingestSessions.client, params.client));
  const project = normalizeProjectName(params.project);
  if (project) conditions.push(eq(ingestSessions.project, project));

  const [rows, [{ total }], clients] = await Promise.all([
    selectSessions()
      .where(and(...conditions))
      .orderBy(desc(ingestSessions.lastSeenAt), desc(ingestSessions.id))
      .limit(params.limit ?? 25)
      .offset(params.offset ?? 0),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(ingestSessions)
      .where(and(...conditions)),
    db
      .selectDistinct({ client: ingestSessions.client })
      .from(ingestSessions)
      .where(and(...ownerConditions(params)))
      .orderBy(asc(ingestSessions.client)),
  ]);

  return {
    sessions: rows.map(toSession),
    total,
    clients: clients.map((c) => c.client).filter((c): c is string => Boolean(c)),
  };
}

export async function getIngestSession(
  params: SessionOwner & { id: string },
): Promise<IngestSessionDetailResponse | null> {
  const [row] = await selectSessions().where(and(eq(ingestSessions.id, params.id), ...ownerConditions(params)));
  if (!row) return null;

  const learned = await db
    .select({
      id: memories.id,
      content: memories.content,
      category: memories.category,
      project: memories.project,
      version: memories.version,
      createdAt: memories.createdAt,
    })
    .from(memories)
    .where(
      and(
        eq(memories.ingestSessionId, row.id),
        eq(memories.userId, params.userId),
        eq(memories.isCurrent, true),
        isNull(memories.deletedAt),
      ),
    )
    .orderBy(asc(memories.createdAt), asc(memories.id))
    .limit(200);

  return {
    session: toSession(row),
    memories: learned.map((m) => ({ ...m, createdAt: m.createdAt.toISOString() })),
  };
}
