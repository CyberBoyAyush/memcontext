import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildProjectCardMessages, parseProjectCard, PROJECT_CARD_MAX_BULLETS } from "./project-card.js";

describe("parseProjectCard", () => {
  it("cleans markers, drops duplicates, fragments and overlong lines, and caps the list", () => {
    const bullets = parseProjectCard({
      bullets: [
        "- Deploy with `make release ENV=prod`.",
        "1. Tests run with Vitest (`pnpm test`).",
        "deploy with `make release env=prod`.",
        "ok",
        "x".repeat(400),
        ...Array.from({ length: 12 }, (_, i) => `Convention number ${i} for this project.`),
      ],
    });
    assert.equal(bullets[0], "Deploy with `make release ENV=prod`.");
    assert.equal(bullets[1], "Tests run with Vitest (`pnpm test`).");
    assert.equal(bullets.length, PROJECT_CARD_MAX_BULLETS);
    assert.ok(!bullets.some((b) => b.length > 220 || b === "ok"));
  });

  it("accepts an empty card and rejects malformed output", () => {
    assert.deepEqual(parseProjectCard({ bullets: [] }), []);
    assert.throws(() => parseProjectCard({ items: ["a"] }));
  });
});

describe("buildProjectCardMessages", () => {
  it("lists memories newest first with date and category, within the input budget", () => {
    const sources = Array.from({ length: 200 }, (_, i) => ({
      content: `fact ${i} ${"y".repeat(300)}`,
      category: "fact",
      createdAt: new Date(Date.UTC(2026, 10, 1)),
    }));
    const [system, user] = buildProjectCardMessages("shop", sources);
    assert.equal(system.role, "system");
    assert.match(user.content, /Project: shop/);
    assert.match(user.content, /- \[2026-11-01, fact\] fact 0 /);
    assert.ok(user.content.length < 18_000);
    assert.ok(!user.content.includes("fact 199 "));
  });
});
