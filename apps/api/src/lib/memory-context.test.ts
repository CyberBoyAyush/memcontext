import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { chunkTranscript, isHandoffContent, isHandoffDone, isValidDay, renderContext, estimateTokens } from "./memory-context.js";
import type { TranscriptMessage } from "@memcontext/types";

const msg = (role: TranscriptMessage["role"], content: string): TranscriptMessage => ({ role, content });

describe("isHandoffContent", () => {
  it("matches in-progress style prefixes", () => {
    for (const s of ["In progress: pagination", "in-progress - x", "WIP: y", "Handoff — z", "  in progress:next"]) {
      assert.equal(isHandoffContent(s), true, s);
    }
  });
  it("ignores normal content", () => {
    for (const s of ["User prefers pnpm", "Progress on pagination is good", "The WIP branch is merged"]) {
      assert.equal(isHandoffContent(s), false, s);
    }
  });
});

describe("isHandoffDone", () => {
  it("recognizes a finished note but not ongoing work", () => {
    for (const s of ["In progress: done — shipped pagination", "WIP: finished - x", "Handoff: completed"]) assert.equal(isHandoffDone(s), true, s);
    for (const s of ["In progress: pagination — next: done button", "In progress: doneness check", "Done with it", "WIP: completed migration; next: backfill records"]) {
      assert.equal(isHandoffDone(s), false, s);
    }
  });
});

describe("chunkTranscript", () => {
  const long = (n: number) => "x".repeat(n);
  it("drops system/tool messages and redacts secrets", () => {
    const r = chunkTranscript(
      [msg("system", "sys"), msg("user", `key ${["sk", "live", "51QxAarav9Hd7Lm2Pq8Rt4Vw6Yz0Bc3Ef5Gh"].join("_")}`), msg("tool", "out"), msg("assistant", "ok")],
      { final: true },
    );
    assert.equal(r.chunks.length, 1);
    assert.ok(!r.chunks[0].includes("sk_live"));
    assert.ok(!r.chunks[0].includes("sys"));
    assert.equal(r.redacted, 1);
    assert.match(r.chunks[0], /^USER: key \[REDACTED_SECRET\]\n\nASSISTANT: ok$/);
  });

  it("keeps leading chunk boundaries stable as the transcript grows", () => {
    const base = [msg("user", long(3000)), msg("assistant", long(3000)), msg("user", long(3000))];
    const a = chunkTranscript(base, { final: true });
    const b = chunkTranscript([...base, msg("assistant", long(3000)), msg("user", long(10))], { final: true });
    assert.equal(a.chunks[0], b.chunks[0]);
  });

  it("redacts a <private> span that crosses the per-line split", () => {
    const content = `${"a".repeat(7990)} <private>${"secret plan ".repeat(5)}</private> after`;
    const r = chunkTranscript([msg("user", content)], { final: true });
    const all = r.chunks.join("\n");
    assert.ok(!all.includes("secret plan"), "private text leaked");
    assert.ok(all.includes("after"), "text after the span was dropped");
  });

  it("splits long messages instead of truncating them", () => {
    const r = chunkTranscript([msg("user", `${"y".repeat(20_000)}END`)], { final: true });
    assert.ok(r.chunks.join("").includes("END"));
  });

  it("marks the date when a conversation moves to a new day", () => {
    const r = chunkTranscript(
      [
        { role: "user", content: "a", at: "2026-10-01T10:00:00Z" },
        { role: "assistant", content: "b", at: "2026-10-01T10:01:00Z" },
        { role: "user", content: "c", at: "2026-10-03T09:00:00Z" },
      ],
      { final: true },
    );
    assert.deepEqual(r.chunks, [
      "[2026-10-01] USER: a\n\nASSISTANT: b",
      "[earlier 2026-10-01, context only]\nUSER: a\n\nASSISTANT: b\n\n[2026-10-03] USER: c",
    ]);
    assert.deepEqual(r.days, ["2026-10-01", "2026-10-03"]);
  });

  it("starts every chunk with its own date", () => {
    const r = chunkTranscript(
      [
        { role: "user", content: long(4000), at: "2026-10-01T10:00:00Z" },
        { role: "user", content: long(4000), at: "2026-12-05T10:00:00Z" },
        { role: "assistant", content: long(4000) },
      ],
      { final: true },
    );
    assert.deepEqual(r.days, ["2026-10-01", "2026-12-05", "2026-12-05"]);
    assert.ok(r.chunks[2].startsWith("[2026-12-05] ASSISTANT:"), r.chunks[2].slice(0, 30));
  });

  it("keeps a question asked before midnight next to its answer", () => {
    const r = chunkTranscript(
      [
        { role: "assistant", content: "Should I book Hotel Atlas for the wedding?", at: "2026-10-01T23:58:00Z" },
        { role: "user", content: "Yes, book it", at: "2026-10-02T00:01:00Z" },
      ],
      { final: true },
    );
    assert.equal(r.days[1], "2026-10-02");
    assert.ok(r.chunks[1].startsWith("[earlier 2026-10-01, context only]"), r.chunks[1]);
    assert.match(r.chunks[1], /Hotel Atlas[\s\S]*\[2026-10-02\] USER: Yes, book it/);
  });

  it("never lets a chunk span two days", () => {
    const r = chunkTranscript(
      [
        { role: "user", content: "a", at: "2026-10-01T10:00:00Z" },
        { role: "user", content: "b", at: "2026-10-03T10:00:00Z" },
      ],
      { final: true },
    );
    assert.deepEqual(r.days, ["2026-10-01", "2026-10-03"]);
    assert.equal(r.chunks.length, 2);
  });

  it("holds back the trailing partial chunk when final=false", () => {
    const r = chunkTranscript([msg("user", long(3000)), msg("assistant", long(3000)), msg("user", "short")], { final: false });
    assert.equal(r.heldBack, true);
    assert.equal(r.chunks.length, 1);
    const f = chunkTranscript([msg("user", "only short")], { final: false });
    assert.equal(f.chunks.length, 0);
    assert.equal(f.heldBack, true);
  });
});

describe("isValidDay", () => {
  it("accepts real days only", () => {
    assert.equal(isValidDay("2026-02-28"), true);
    for (const d of ["2026-00-01", "2026-02-30", "2026-13-01", "2026-1-01", "x"]) assert.equal(isValidDay(d), false, d);
  });
});

describe("renderContext", () => {
  const d = new Date("2026-10-21T10:00:00Z");
  it("renders compact lines, reports only the ids that fit, and respects the budget", () => {
    const lines = Array.from({ length: 40 }, (_, i) => ({ id: `m${i}`, content: `fact number ${i} with some words`, createdAt: d }));
    const r = renderContext(
      [
        { title: "In progress", lines: [{ id: "h", content: "In progress: pagination, next add nextCursor", createdAt: d, client: "codex" }] },
        { title: "Relevant", lines: [{ id: "w", content: "Wedding on Dec 8", createdAt: d, client: "chatgpt", project: "life", previous: [{ content: "Wedding on Dec 6", createdAt: new Date("2026-10-07") }] }, ...lines] },
      ],
      200,
      "shop",
    );
    assert.ok(r.tokens <= 200 + 10, `tokens ${r.tokens}`);
    assert.match(r.text, /## In progress\n- In progress: pagination, next add nextCursor\n/);
    assert.match(r.text, /- Wedding on Dec 8 \(project life\) \(was: Wedding on Dec 6\)/);
    assert.doesNotMatch(r.text, /via |2026-10-21/);
    assert.ok(r.included < 42);
    assert.equal(r.includedIds.length, r.included);
    for (const id of r.includedIds) assert.match(r.text, id === "h" ? /pagination/ : id === "w" ? /Wedding/ : new RegExp(`fact number ${id.slice(1)} `));
    assert.ok(!r.includedIds.includes("m39"));
    assert.equal(estimateTokens("abcd"), 1);
  });

  it("omits the project label for the current project", () => {
    const r = renderContext([{ title: "R", lines: [{ content: "Shop deploys to Fly.io", createdAt: d, project: "shop" }] }], 300, "shop");
    assert.match(r.text, /- Shop deploys to Fly\.io\n/);
  });

  it("says when there is nothing yet", () => {
    assert.match(renderContext([], 300).text, /no relevant memory yet/);
  });
});
