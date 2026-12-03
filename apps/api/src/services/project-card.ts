import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db, memories, projectCards } from "../db/index.js";
import { generateProjectCard } from "../lib/openrouter.js";
import { logger } from "../lib/logger.js";

const MIN_SOURCE_MEMORIES = 3;
const MAX_SOURCE_MEMORIES = 80;
// A busy session saves several memories in a row: rebuild at most this often per project.
const REFRESH_DEBOUNCE_MS = 2 * 60 * 1000;
// The first card of a project is awaited this long at session start; slower builds finish in the background.
const FIRST_BUILD_WAIT_MS = 3_000;

export interface ProjectCard {
  project: string;
  /** One stable fact per line. */
  bullets: string[];
  updatedAt: Date;
}

interface Owner {
  userId: string;
  workspaceId: string;
}

const building = new Map<string, Promise<ProjectCard | null>>();

/** The project's current, durable personal memories (what a card is built from). */
function sourceConditions(owner: Owner, scope: string | undefined, project: string) {
  return and(
    eq(memories.workspaceId, owner.workspaceId),
    eq(memories.userId, owner.userId),
    eq(memories.memoryType, "member"),
    isNull(memories.vaultId),
    scope ? eq(memories.scope, scope) : isNull(memories.scope),
    eq(memories.project, project),
    eq(memories.isCurrent, true),
    isNull(memories.deletedAt),
    isNull(memories.kind),
    sql`(${memories.validUntil} IS NULL OR ${memories.validUntil} > NOW())`,
  );
}

/**
 * Fingerprint of the source set (ids plus content, category and project, so in-place edits count too), and the
 * fingerprint of only the sources created up to `builtAt`: equal to the card's stored signature when everything
 * the card was built from is still there unchanged (only additions since), i.e. the old card is still safe to show.
 */
const sourceItem = sql`${memories.id}::text || ':' || md5(${memories.content} || '|' || coalesce(${memories.category}, '') || '|' || coalesce(${memories.project}, ''))`;

async function sourceSignature(owner: Owner, scope: string | undefined, project: string, builtAt?: Date) {
  const item = sourceItem;
  const cutoff = builtAt ?? new Date(0);
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      digest: sql<string | null>`md5(string_agg(${item}, ',' ORDER BY ${memories.id}))`,
      oldCount: sql<number>`(count(*) FILTER (WHERE ${memories.createdAt} <= ${cutoff}))::int`,
      oldDigest: sql<string | null>`md5(string_agg(${item}, ',' ORDER BY ${memories.id}) FILTER (WHERE ${memories.createdAt} <= ${cutoff}))`,
    })
    .from(memories)
    .where(sourceConditions(owner, scope, project));
  return {
    count: row?.count ?? 0,
    signature: `${row?.count ?? 0}:${row?.digest ?? ""}`,
    unchangedSince: `${row?.oldCount ?? 0}:${row?.oldDigest ?? ""}`,
  };
}

/** Count + digest of the current source set (what a card's freshness is checked against). */
const signatureColumns = {
  count: sql<number>`count(*)::int`,
  digest: sql<string | null>`md5(string_agg(${sourceItem}, ',' ORDER BY ${memories.id}))`,
};
const signatureOf = (row?: { count: number; digest: string | null }) => `${row?.count ?? 0}:${row?.digest ?? ""}`;

async function build(owner: Owner, scope: string | undefined, project: string): Promise<ProjectCard | null> {
  // The model input and its signature come from one snapshot, so the stored signature describes exactly the
  // memories the card summarizes.
  const { sources, signature, count } = await db.transaction(
    async (tx) => {
      const [sig] = await tx.select(signatureColumns).from(memories).where(sourceConditions(owner, scope, project));
      const rows = await tx
        .select({ content: memories.content, category: memories.category, createdAt: memories.createdAt })
        .from(memories)
        .where(sourceConditions(owner, scope, project))
        .orderBy(desc(memories.createdAt))
        .limit(MAX_SOURCE_MEMORIES);
      return { sources: rows, signature: signatureOf(sig), count: sig?.count ?? 0 };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  // The project may have dropped below the minimum since the caller checked: no card then.
  if (count < MIN_SOURCE_MEMORIES) return null;
  const bullets = await generateProjectCard(project, sources);
  const content = bullets.join("\n");
  const now = new Date();
  // Published only if the sources are still exactly the ones it was built from (checked under a per-card lock):
  // a build that raced an edit or deletion is discarded instead of overwriting a newer card or repeating a stale fact.
  const published = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${JSON.stringify(["project_card", owner.workspaceId, owner.userId, scope ?? "", project])}))`);
    const [row] = await tx.select(signatureColumns).from(memories).where(sourceConditions(owner, scope, project));
    if (signatureOf(row) !== signature) return false;
    // An empty card is stored too, so a project with nothing stable isn't rebuilt on every session.
    await tx
      .insert(projectCards)
      .values({ userId: owner.userId, workspaceId: owner.workspaceId, scope: scope ?? "", project, content, sourceSignature: signature, generatedAt: now })
      .onConflictDoUpdate({
        target: [projectCards.workspaceId, projectCards.userId, projectCards.scope, projectCards.project],
        set: { content, sourceSignature: signature, generatedAt: now },
      });
    return true;
  });
  return published && bullets.length ? { project, bullets, updatedAt: now } : null;
}

/**
 * The project's card for session start. Rebuilt when the project's memories changed (debounced); a stale card is
 * returned while the new one builds in the background, and a first card is awaited only briefly. Never throws.
 */
export async function getProjectCard(owner: Owner, scope: string | undefined, project: string): Promise<ProjectCard | null> {
  try {
    const current = await db
        .select()
        .from(projectCards)
        .where(
          and(
            eq(projectCards.workspaceId, owner.workspaceId),
            eq(projectCards.userId, owner.userId),
            eq(projectCards.scope, scope ?? ""),
            eq(projectCards.project, project),
          ),
        )
        .limit(1)
        .then((rows) => rows[0]);
    const source = await sourceSignature(owner, scope, project, current?.generatedAt);
    const card: ProjectCard | null =
      current && current.content ? { project, bullets: current.content.split("\n").filter(Boolean), updatedAt: current.generatedAt } : null;
    if (source.count < MIN_SOURCE_MEMORIES) return null;
    const fresh = current?.sourceSignature === source.signature;
    if (fresh) return card;
    // The old card is safe to show only when everything it was built from is still there unchanged (additions only);
    // after an edit, deletion or expiry it could repeat a fact that is no longer true.
    const safeStale = !!current && current.sourceSignature === source.unchangedSince;
    const recentlyBuilt = current && Date.now() - current.generatedAt.getTime() < REFRESH_DEBOUNCE_MS;
    if (recentlyBuilt && safeStale) return card;

    // Keyed by the exact source set: a caller whose sources changed never joins a build of an older set.
    const key = JSON.stringify([owner.workspaceId, owner.userId, scope ?? "", project, source.signature]);
    let pending = building.get(key);
    if (!pending) {
      pending = build(owner, scope, project)
        .catch((error: unknown) => {
          logger.warn({ userId: owner.userId, project, errorMessage: error instanceof Error ? error.message : String(error) }, "project card build failed");
          return null;
        })
        .finally(() => building.delete(key));
      building.set(key, pending);
    }
    // A safe stale card is served while the new one builds.
    if (safeStale) return card;
    const built = await Promise.race([pending, new Promise<null>((resolve) => setTimeout(() => resolve(null), FIRST_BUILD_WAIT_MS).unref())]);
    return built ?? (safeStale ? card : null);
  } catch (error) {
    logger.warn({ userId: owner.userId, project, errorMessage: error instanceof Error ? error.message : String(error) }, "project card unavailable");
    return null;
  }
}
