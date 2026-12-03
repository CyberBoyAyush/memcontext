// Detects transcripts of one-shot generator sessions other apps run (not the user's conversation).
// Mirrors packages/core/src/automated.ts in memcontext-plugins, so older plugins and other clients are covered too.
// A generator sends exactly one request and never continues, so a session counts only when its single user
// message starts with a known template; a user who pastes a template and keeps talking is never affected.
import type { TranscriptMessage } from "@memcontext/types";

const HELPER_PROMPTS = [
  /^[\s"'`]*Generate a title that will help the user recognize this T3 Code thread/i,
  /^[\s"'`]*Regenerate the title for an existing T3 Code thread/i,
  /^[\s"'`]*You generate concise git branch names/i,
  /^[\s"'`]*You write concise git commit messages/i,
  /^[\s"'`]*You write source control change request content/i,
  /^[\s"'`]*You prepare a guided tour of change request/i,
];

export function isAutomatedTranscript(messages: readonly TranscriptMessage[]): boolean {
  const users = messages.filter((m) => m.role === "user");
  if (users.length !== 1) return false;
  const head = users[0].content.slice(0, 300);
  return HELPER_PROMPTS.some((re) => re.test(head));
}
