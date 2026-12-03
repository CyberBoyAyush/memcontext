// One-time, reversible clean-up of personal memories saved before the quality gate and the strict extractor.
//   Long notes (> 350 chars) are split into atomic facts by the strict note extractor; the note is retired.
//   Short notes are re-judged by the agent-save quality gate; clear noise (durable score < 0.25) is retired.
// "Retired" = is_current=false (search, context and the dashboard list ignore it); nothing is deleted.
// A long note the extractor finds nothing in is retired only when the gate also calls it noise.
// Every change is logged in memory_rebuild_log under a run id, so a run can be reverted exactly.
//
//   pnpm exec tsx --env-file=.env scripts/rebuild-memory-store.ts [--user <id>] [--limit <n>]     dry run (no writes)
//   pnpm exec tsx --env-file=.env scripts/rebuild-memory-store.ts --apply [--user <id>]           apply, prints run id
//   pnpm exec tsx --env-file=.env scripts/rebuild-memory-store.ts --revert <runId>                undo a run
// Never touched: preferences, user-written memories (source "web"), in-progress notes, Context Vault knowledge,
// versioned memories, and memories with any feedback.
import "../src/env.js";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, memories, memoryRebuildLog } from "../src/db/index.js";
import { extractTranscriptMemories } from "../src/lib/openrouter.js";
import { judgeAgentMemory } from "../src/lib/memory-gate.js";
import { isOnlySecret, redactSecrets } from "../src/lib/redact.js";
import { generateEmbedding } from "../src/services/embedding.js";
import { findSimilarMemories } from "../src/services/memory.js";
import { decrementMemoryCount, incrementMemoryCount } from "../src/services/subscription.js";

const SPLIT_OVER_CHARS = 350;
const RETIRE_BELOW_SCORE = 0.25;
// A split-out fact this close to an existing memory is already known.
const DUPLICATE_DISTANCE = 0.15;
// Planning (model calls) runs in parallel; changes are applied one note at a time, so dedup is deterministic.
const CONCURRENCY = 8;

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const apply = args.includes("--apply");
const revertRun = flag("--revert");
const onlyUser = flag("--user");
const limit = flag("--limit") ? Number(flag("--limit")) : undefined;

type Row = typeof memories.$inferSelect;

async function candidates(): Promise<Row[]> {
  const rows = await db
    .select()
    .from(memories)
    .where(
      and(
        eq(memories.memoryType, "member"),
        isNull(memories.vaultId),
        eq(memories.isCurrent, true),
        isNull(memories.deletedAt),
        isNull(memories.kind),
        isNull(memories.rootId),
        inArray(memories.source, ["mcp", "api", "openclaw"]),
        sql`${memories.category} IS DISTINCT FROM 'preference'`,
        sql`NOT EXISTS (SELECT 1 FROM memories s WHERE s.supersedes_id = ${memories.id})`,
        sql`NOT EXISTS (SELECT 1 FROM memory_feedback f WHERE f.memory_id = ${memories.id})`,
        onlyUser ? eq(memories.userId, onlyUser) : undefined,
      ),
    )
    .orderBy(memories.createdAt);
  return limit ? rows.slice(0, limit) : rows;
}

interface Plan {
  row: Row;
  action: "split" | "retire" | "keep";
  reason: string;
  facts?: Array<{ content: string; category?: string }>;
}

async function planFor(row: Row): Promise<Plan> {
  // Nothing secret leaves for a model, and nothing secret comes back into the store.
  const text = redactSecrets(row.content).text;
  if (isOnlySecret(text)) return { row, action: "keep", reason: "secret only" };
  if (row.content.length > SPLIT_OVER_CHARS) {
    try {
      const facts = (await extractTranscriptMemories(text, row.createdAt.toISOString().slice(0, 10), "note"))
        .map((f) => ({ ...f, content: redactSecrets(f.content).text }))
        .filter((f) => !isOnlySecret(f.content));
      // Nothing extracted: retired only if the quality gate agrees it is noise (below), else kept as it is.
      if (facts.length) return { row, action: "split", reason: `split into ${facts.length}`, facts };
    } catch {
      return { row, action: "keep", reason: "extractor unavailable" };
    }
  }
  const verdict = await judgeAgentMemory(text);
  return verdict.score !== undefined && verdict.score < RETIRE_BELOW_SCORE
    ? { row, action: "retire", reason: `noise (durable ${verdict.score.toFixed(2)})` }
    : { row, action: "keep", reason: "durable" };
}

async function pool<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

const cosineDistance = (a: number[], b: number[]) => {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return 1 - dot / (Math.sqrt(na) * Math.sqrt(nb));
};

/** Applies one plan. `retiring` = every note this run retires (never a dedup baseline); `accepted` = facts created so far. */
async function execute(
  runId: string,
  plan: Plan,
  retiring: Set<string>,
  accepted: number[][],
): Promise<{ created: number; duplicates: number; conflict: boolean }> {
  const { row } = plan;
  const owner = { userId: row.userId, workspaceId: row.workspaceId ?? undefined };
  const fresh: Array<{ content: string; category?: string; embedding: number[] }> = [];
  let duplicates = 0;
  for (const fact of plan.facts ?? []) {
    const embedding = await generateEmbedding(fact.content);
    const similar = await findSimilarMemories(row.userId, embedding, row.id, row.scope ?? undefined, {
      workspaceId: owner.workspaceId,
      memoryType: "member",
      project: row.project ?? undefined,
      acrossProjects: true,
    });
    const known =
      similar.some((m) => !retiring.has(m.id) && Number(m.distance) < DUPLICATE_DISTANCE) ||
      [...accepted, ...fresh.map((f) => f.embedding)].some((e) => cosineDistance(e, embedding) < DUPLICATE_DISTANCE);
    if (known) duplicates++;
    else fresh.push({ ...fact, embedding });
  }
  const created = await db.transaction(async (tx) => {
    // Re-check under a row lock: the note must be unchanged and still eligible (no feedback, no newer version).
    const locked = await tx.execute(sql`
      SELECT id FROM memories m
      WHERE m.id = ${row.id} AND m.is_current AND m.deleted_at IS NULL AND m.content = ${row.content}
        AND NOT EXISTS (SELECT 1 FROM memories s WHERE s.supersedes_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM memory_feedback f WHERE f.memory_id = m.id)
      FOR UPDATE`);
    if (locked.rows.length === 0) return null;
    await tx.update(memories).set({ isCurrent: false }).where(eq(memories.id, row.id));
    await tx.insert(memoryRebuildLog).values({ runId, memoryId: row.id, action: "retired", reason: plan.reason });
    await decrementMemoryCount(row.userId, tx, owner.workspaceId);
    for (const fact of fresh) {
      const [inserted] = await tx
        .insert(memories)
        .values({
          userId: row.userId,
          workspaceId: row.workspaceId,
          scope: row.scope,
          memoryType: "member",
          content: fact.content,
          embedding: fact.embedding,
          category: fact.category ?? row.category,
          project: row.project,
          source: row.source,
          client: row.client,
          ingestSessionId: row.ingestSessionId,
          validFrom: row.validFrom,
          validUntil: row.validUntil,
          // Keeps the original age, so recency-based views stay correct.
          createdAt: row.createdAt,
        })
        .returning({ id: memories.id });
      await tx.insert(memoryRebuildLog).values({ runId, memoryId: inserted.id, action: "created", reason: `from ${row.id}` });
      await incrementMemoryCount(row.userId, tx, owner.workspaceId);
    }
    return fresh.length;
  });
  if (created === null) return { created: 0, duplicates: 0, conflict: true };
  accepted.push(...fresh.map((f) => f.embedding));
  return { created, duplicates, conflict: false };
}

/**
 * Undo a run, one original note at a time: the note comes back and the facts split from it go away. A group whose
 * facts were changed since (updated, deleted, superseded) is left as is and reported; its log entries are kept.
 */
async function revert(runId: string) {
  const entries = await db.select().from(memoryRebuildLog).where(eq(memoryRebuildLog.runId, runId));
  if (!entries.length) throw new Error(`no run ${runId}`);
  const originals = entries.filter((e) => e.action === "retired");
  let restored = 0;
  let removed = 0;
  const conflicts: string[] = [];
  for (const original of originals) {
    const children = entries.filter((e) => e.action === "created" && e.reason === `from ${original.memoryId}`);
    const ok = await db.transaction(async (tx) => {
      const ids = [original.memoryId, ...children.map((c) => c.memoryId)];
      const rows = await tx.execute(sql`
        SELECT m.id, m.is_current, m.deleted_at IS NOT NULL AS deleted,
               EXISTS (SELECT 1 FROM memories s WHERE s.supersedes_id = m.id) AS superseded
        FROM memories m WHERE m.id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)}) FOR UPDATE`);
      const byId = new Map(rows.rows.map((r) => [String(r.id), r as { is_current: boolean; deleted: boolean; superseded: boolean }]));
      const orig = byId.get(original.memoryId);
      const unchanged =
        !!orig && !orig.is_current && !orig.deleted && !orig.superseded &&
        children.every((c) => {
          const r = byId.get(c.memoryId);
          return !!r && r.is_current && !r.deleted && !r.superseded;
        });
      if (!unchanged) return false;
      const [o] = await tx
        .update(memories)
        .set({ isCurrent: true })
        .where(eq(memories.id, original.memoryId))
        .returning({ userId: memories.userId, workspaceId: memories.workspaceId });
      await incrementMemoryCount(o.userId, tx, o.workspaceId ?? undefined);
      for (const c of children) {
        await tx.update(memories).set({ isCurrent: false, deletedAt: new Date() }).where(eq(memories.id, c.memoryId));
        await decrementMemoryCount(o.userId, tx, o.workspaceId ?? undefined);
      }
      await tx.delete(memoryRebuildLog).where(inArray(memoryRebuildLog.id, [original.id, ...children.map((c) => c.id)]));
      return true;
    });
    if (ok) {
      restored++;
      removed += children.length;
    } else conflicts.push(original.memoryId);
  }
  console.log(JSON.stringify({ reverted: runId, restored, removed, conflicts: conflicts.length, conflictIds: conflicts.slice(0, 20) }));
}

if (revertRun) {
  await revert(revertRun);
} else {
  const rows = await candidates();
  console.log(`candidates: ${rows.length}${apply ? "" : " (dry run: no writes)"}`);
  const plans = await pool(rows, planFor);
  const summary = { keep: 0, retire: 0, split: 0, factsFromSplits: 0, created: 0, duplicates: 0, conflicts: 0 };
  const reasons: Record<string, number> = {};
  for (const p of plans) {
    summary[p.action]++;
    const reason = p.reason.replace(/[\d.]+/g, "#");
    reasons[reason] = (reasons[reason] ?? 0) + 1;
    summary.factsFromSplits += p.facts?.length ?? 0;
  }
  const show = (p: Plan) => `  [${p.reason}] ${p.row.content.slice(0, 140).replace(/\s+/g, " ")}`;
  console.log("sample retired:\n" + plans.filter((p) => p.action === "retire").slice(0, 8).map(show).join("\n"));
  console.log(
    "sample splits:\n" +
      plans
        .filter((p) => p.action === "split")
        .slice(0, 4)
        .map((p) => `${show(p)}\n${(p.facts ?? []).map((f) => `      -> ${f.content}`).join("\n")}`)
        .join("\n"),
  );
  if (apply) {
    const runId = `rebuild-${new Date().toISOString().slice(0, 19)}-${randomUUID().slice(0, 8)}`;
    const changes = plans.filter((p) => p.action !== "keep");
    const retiring = new Set(changes.map((p) => p.row.id));
    const accepted: number[][] = [];
    for (const p of changes) {
      const r = await execute(runId, p, retiring, accepted);
      summary.created += r.created;
      summary.duplicates += r.duplicates;
      summary.conflicts += r.conflict ? 1 : 0;
    }
    console.log(`run id: ${runId} (revert with --revert ${runId})`);
  }
  console.log(JSON.stringify({ ...summary, reasons }));
}
process.exit(0);
