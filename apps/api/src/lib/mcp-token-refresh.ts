import { createHash } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, rateLimits } from "../db/index.js";
import { oauthRefreshToken } from "../db/auth-schema.js";
import { logger } from "./logger.js";

/** Repeating a refresh this soon after it happened is normal: parallel processes, a timeout, a retry. */
export const REFRESH_OVERLAP_SECONDS = 300;
/** How long an answer nobody ever used can still be fetched again (a laptop that slept over a weekend). */
const LOST_ANSWER_MS = 72 * 60 * 60 * 1000;
/** Late repeats per sign-in and week. Hooks killed mid-refresh need a few; someone sharing a stolen token needs them all the time. */
const LATE_REPEATS_PER_WEEK = 5;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const ANSWER_READY_TIMEOUT_MS = 3_000;
const ANSWER_POLL_MS = 100;
const REPLAY_ALLOWED_MS = 60_000;
/** Time Better Auth keeps to serve a retry admitted at the very end of that minute. */
const REPLAY_MARGIN_MS = 5_000;
const USED_ANSWERS_REMEMBERED = 5_000;

type RefreshRow = typeof oauthRefreshToken.$inferSelect;
type Handler = (request: Request) => Promise<Response>;

// Better Auth stores refresh tokens as an unpadded base64url SHA-256.
async function findRefreshRow(token: string): Promise<RefreshRow | undefined> {
  const stored = createHash("sha256").update(token).digest("base64url");
  const [row] = await db.select().from(oauthRefreshToken).where(eq(oauthRefreshToken.token, stored)).limit(1);
  return row;
}

/** Every refresh token of one sign-in keeps the id of the authorization code it started from. */
function grantOf(row: RefreshRow) {
  if (!row.authorizationCodeId) return null;
  return and(
    eq(oauthRefreshToken.authorizationCodeId, row.authorizationCodeId),
    eq(oauthRefreshToken.clientId, row.clientId),
    eq(oauthRefreshToken.userId, row.userId),
  );
}

function oauthError(status: 400 | 503, error: string, description: string): Response {
  return Response.json(
    { error, error_description: description },
    { status, headers: { "Cache-Control": "no-store", ...(status === 503 ? { "Retry-After": "2" } : {}) } },
  );
}

const retryLater = () => oauthError(503, "temporarily_unavailable", "refresh in progress, retry shortly");

async function waitForAnswer(token: string, row: RefreshRow): Promise<RefreshRow | undefined> {
  const deadline = Date.now() + ANSWER_READY_TIMEOUT_MS;
  let current: RefreshRow | undefined = row;
  while (current && !current.rotationReplayResponse && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, ANSWER_POLL_MS));
    current = await findRefreshRow(token);
  }
  return current;
}

/** The answer to this refresh was never used, and the token it carried is still the active one. */
async function isLostAnswer(row: RefreshRow): Promise<boolean> {
  const grant = grantOf(row);
  if (!grant || !row.rotatedAt || !row.rotationReplayResponse || row.rotationAnswerUsedAt) return false;
  if (Date.now() - row.rotatedAt.getTime() > LOST_ANSWER_MS) return false;
  // A rotation stamps the old row's rotatedAt and the new row's createdAt with the same second.
  const [active] = await db
    .select({ id: oauthRefreshToken.id })
    .from(oauthRefreshToken)
    .where(and(grant, isNull(oauthRefreshToken.revoked), eq(oauthRefreshToken.createdAt, row.rotatedAt)))
    .limit(1);
  return !!active;
}

/** Opens a short repeat window for a lost answer and counts it. Requests inside that window share it. */
async function openLateRepeat(row: RefreshRow): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({ repeatableUntil: oauthRefreshToken.rotationReplayExpiresAt })
      .from(oauthRefreshToken)
      .where(eq(oauthRefreshToken.id, row.id))
      .for("update");
    if (!current) return false;
    if ((current.repeatableUntil?.getTime() ?? 0) > Date.now() + REPLAY_MARGIN_MS) return true;

    const expired = sql`${rateLimits.resetAt} < now()`;
    const [{ count }] = await tx
      .insert(rateLimits)
      .values({ key: `mcp-late-refresh:${row.authorizationCodeId}`, count: 1, resetAt: new Date(Date.now() + WEEK_MS) })
      .onConflictDoUpdate({
        target: rateLimits.key,
        set: {
          count: sql`CASE WHEN ${expired} THEN 1 ELSE ${rateLimits.count} + 1 END`,
          resetAt: sql`CASE WHEN ${expired} THEN excluded.reset_at ELSE ${rateLimits.resetAt} END`,
        },
      })
      .returning({ count: rateLimits.count });
    if (count > LATE_REPEATS_PER_WEEK) return false;
    await tx
      .update(oauthRefreshToken)
      .set({ rotationReplayExpiresAt: new Date(Date.now() + REPLAY_ALLOWED_MS + REPLAY_MARGIN_MS) })
      .where(eq(oauthRefreshToken.id, row.id));
    return true;
  });
}

/** Client id as sent in the form or in an HTTP Basic header. */
function claimedClientId(request: Request, form: URLSearchParams): string | null {
  const basic = /^Basic\s+(\S+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1];
  if (!basic) return form.get("client_id");
  const user = Buffer.from(basic, "base64").toString().split(":")[0];
  try {
    return decodeURIComponent(user);
  } catch {
    return user;
  }
}

/**
 * A refresh token that was already rotated. Better Auth repeats the stored answer while rotationReplayExpiresAt is in
 * the future, and otherwise deletes every refresh token of that client and user, including other devices. So the
 * decision is made here and Better Auth only runs its checks (client, expiry, scope, DPoP) and the repeat.
 */
async function refreshRotatedToken(token: string, found: RefreshRow, clientId: string | null, request: Request, handle: Handler): Promise<Response> {
  let row = found;
  const overlaps = !!row.rotatedAt && Date.now() - row.rotatedAt.getTime() < REFRESH_OVERLAP_SECONDS * 1000;
  if (overlaps && !row.rotationReplayResponse) {
    const ready = await waitForAnswer(token, row);
    if (!ready?.rotationReplayResponse) return retryLater();
    row = ready;
  }
  const replayUntil = new Date(Date.now() + REPLAY_ALLOWED_MS);
  if (overlaps) {
    await db.update(oauthRefreshToken).set({ rotationReplayExpiresAt: replayUntil }).where(eq(oauthRefreshToken.id, row.id));
    return handle(request);
  }
  if ((await isLostAnswer(row)) && (await openLateRepeat(row))) {
    logger.info({ clientId: row.clientId, userId: row.userId }, "mcp refresh answer repeated: it was never used");
    return handle(request);
  }

  // Reuse. Without a stored answer Better Auth validates the request and then just refuses it. It needs a rotation date
  // for that; an explicitly revoked token has none and gets one in the distant past.
  await db
    .update(oauthRefreshToken)
    .set({ rotatedAt: row.rotatedAt ?? new Date(0), rotationReplayResponse: null, rotationReplayExpiresAt: replayUntil })
    .where(eq(oauthRefreshToken.id, row.id));
  const response = await handle(request);
  const { error } = (await response.clone().json().catch(() => ({}))) as { error?: string };
  const grant = grantOf(row);
  if (error === "invalid_grant" && grant && clientId === row.clientId && row.expiresAt.getTime() > Date.now()) {
    // Twice: a refresh running right now can add its new token while the first statement runs. One that adds it later
    // finds its old token gone and removes it itself (see handleMcpTokenRequest).
    await db.delete(oauthRefreshToken).where(grant);
    await db.delete(oauthRefreshToken).where(grant);
    logger.warn({ clientId: row.clientId, userId: row.userId }, "mcp refresh token reused: sign-in ended");
  }
  return response;
}

/**
 * Runs a /oauth2/token request. Refresh tokens work once, but a lost answer or two refreshes at the same time must not
 * sign the client out, and reuse of an old token must end only the sign-in it belongs to.
 */
export async function handleMcpTokenRequest(request: Request, handle: Handler): Promise<Response> {
  const form = new URLSearchParams(await request.clone().text().catch(() => ""));
  const token = form.get("refresh_token");
  if (form.get("grant_type") !== "refresh_token" || !token) return handle(request);

  try {
    const row = await findRefreshRow(token);
    const clientId = claimedClientId(request, form);
    if (!row || (clientId && clientId !== row.clientId)) return await handle(request);
    if (row.revoked) return await refreshRotatedToken(token, row, clientId, request, handle);

    const response = await handle(request.clone());
    if (response.ok) {
      const grant = grantOf(row);
      if (!grant || (await findRefreshRow(token))) return response;
      // The sign-in was ended while this refresh was running: the new token must not outlive it.
      await db.delete(oauthRefreshToken).where(grant);
      return oauthError(400, "invalid_grant", "session not found");
    }
    if (response.status !== 400) return response;
    const latest = await findRefreshRow(token);
    if (!latest?.revoked) return response;
    // Another request rotated it in between. DPoP proofs and client assertions are single use: that client must send new ones.
    if (request.headers.has("DPoP") || form.has("client_assertion")) return retryLater();
    return await refreshRotatedToken(token, latest, clientId, request, handle);
  } catch (error) {
    logger.error({ errorMessage: error instanceof Error ? error.message : String(error) }, "mcp token refresh failed");
    return retryLater();
  }
}

const usedAnswers = new Set<string>();

/**
 * Records that the client received a refresh answer, seen from the first use of its access token (issued in the same
 * second as the rotation). From then on the old refresh token is no longer a lost answer but reuse.
 */
export function markRefreshAnswerUsed(token: { userId: string; clientId: string; workspaceId: string; issuedAt: number }): void {
  const key = `${token.userId}:${token.clientId}:${token.workspaceId}:${token.issuedAt}`;
  if (usedAnswers.has(key)) return;
  usedAnswers.add(key);
  if (usedAnswers.size > USED_ANSWERS_REMEMBERED) usedAnswers.delete(usedAnswers.values().next().value as string);
  db.update(oauthRefreshToken)
    .set({ rotationAnswerUsedAt: new Date() })
    .where(
      and(
        eq(oauthRefreshToken.userId, token.userId),
        eq(oauthRefreshToken.clientId, token.clientId),
        eq(oauthRefreshToken.referenceId, token.workspaceId),
        eq(oauthRefreshToken.rotatedAt, new Date(token.issuedAt * 1000)),
      ),
    )
    .catch((error: unknown) => {
      usedAnswers.delete(key);
      logger.warn({ errorMessage: error instanceof Error ? error.message : String(error) }, "mcp refresh answer not marked as used");
    });
}
