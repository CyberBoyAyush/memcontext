import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { KEEP_THRESHOLD, verdictFrom } from "./memory-gate.js";
import { isAutomatedTranscript } from "./automated-transcript.js";
import { buildTranscriptExtractionPrompt } from "./transcript-extraction.js";

describe("verdictFrom", () => {
  it("keeps at or above the threshold and maps the category", () => {
    assert.deepEqual(verdictFrom({ durable: { noul: 0.94 }, category: { choice: "preference" } }), { keep: true, score: 0.94, category: "preference" });
    assert.equal(verdictFrom({ durable: { noul: KEEP_THRESHOLD } }).keep, true);
  });
  it("skips below the threshold and ignores unknown categories", () => {
    assert.deepEqual(verdictFrom({ durable: { noul: 0.07 }, category: { choice: "other" } }), { keep: false, score: 0.07 });
  });
  it("threshold sits between the calibrated must-keep (>=0.66) and noise (<=0.22) scores", () => {
    assert.ok(KEEP_THRESHOLD > 0.22 && KEEP_THRESHOLD < 0.66);
  });
});

describe("isAutomatedTranscript", () => {
  const t = (...users: string[]) => users.flatMap((content) => [{ role: "user" as const, content }, { role: "assistant" as const, content: "ok" }]);
  it("flags known generator templates", () => {
    assert.equal(isAutomatedTranscript(t("Generate a title that will help the user recognize this T3 Code thread weeks later.\nReturn JSON with keys title and needsRefinement.")), true);
    assert.equal(isAutomatedTranscript(t("You write concise git commit messages.\nRules: ...")), true);
    assert.equal(isAutomatedTranscript(t('"Generate a title that will help the user recognize this T3 Code thread weeks later."')), true);
  });
  it("leaves real conversations alone, including one-shot JSON requests and quoted templates", () => {
    assert.equal(isAutomatedTranscript(t("Our billing service is moving to Dublin. Return JSON with keys region and date.")), false);
    assert.equal(isAutomatedTranscript(t("Can you look at why the T3 title generator prompt says 'recognize this T3 Code thread'?")), false);
    assert.equal(isAutomatedTranscript(t("Deploy the API before the dashboard", "Generate a title that will help the user recognize this T3 Code thread")), false);
    // A user who pastes a template and keeps talking is a conversation, not a generator.
    assert.equal(isAutomatedTranscript(t('"You write concise git commit messages." Can you tighten this prompt?', "Yes, use that version.")), false);
  });
});

describe("buildTranscriptExtractionPrompt kinds", () => {
  it("frames agent notes differently from chats", () => {
    assert.match(buildTranscriptExtractionPrompt("x", "2026-11-30", "note"), /long note an AI agent asked to save/);
    assert.match(buildTranscriptExtractionPrompt("x", "2026-11-30", "note"), /note was written on 2026-11-30/);
    assert.match(buildTranscriptExtractionPrompt("x", "2026-11-30"), /chat between the USER and an AI ASSISTANT/);
  });
});
