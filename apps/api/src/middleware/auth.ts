import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { db, apiKeys, subscriptions, workspaceMembers } from "../db/index.js";
import { getPlanUsage } from "../services/subscription.js";
import { hashApiKey } from "../utils/index.js";
import { logger } from "../lib/logger.js";
import { and, eq, sql } from "drizzle-orm";

export interface AuthContext {
  userId: string;
  workspaceId: string;
  keyId: string;
  keyHash: string;
  plan: string;
  memoryCount: number;
  memoryLimit: number;
}

export const authMiddleware = createMiddleware<{
  Variables: {
    auth: AuthContext;
  };
}>(async (c, next) => {
  const apiKeyHeader = c.req.header("X-API-Key");
  const requestId = c.get("requestId") || "unknown";
  const ip =
    c.req.header("x-forwarded-for")?.split(",")[0].trim() ||
    c.req.header("x-real-ip") ||
    "unknown";

  if (!apiKeyHeader) {
    logger.warn(
      {
        requestId,
        ip,
        path: c.req.path,
        reason: "missing_api_key",
      },
      "auth failed - missing api key",
    );

    throw new HTTPException(401, {
      message: "Unauthorized: Valid API key required",
    });
  }

  const auth = await validateApiKey(apiKeyHeader, requestId, ip);

  if (!auth) {
    logger.warn(
      {
        requestId,
        ip,
        keyPrefix: apiKeyHeader.substring(0, 8) + "...",
        reason: "invalid_api_key",
      },
      "auth failed - invalid api key",
    );

    throw new HTTPException(401, {
      message: "Unauthorized: Valid API key required",
    });
  }

  logger.debug(
    {
      requestId,
      userId: auth.userId,
      plan: auth.plan,
      memoryCount: auth.memoryCount,
      memoryLimit: auth.memoryLimit,
    },
    "auth success",
  );

  c.set("auth", auth);
  return next();
});

export async function validateApiKey(
  key: string,
  requestId: string,
  ip: string,
): Promise<AuthContext | null> {
  const keyHash = hashApiKey(key);
  const start = performance.now();
  // One round trip: the key's binding, live workspace membership and the workspace's plan.
  const [row] = await db
    .select({
      id: apiKeys.id,
      userId: apiKeys.userId,
      workspaceId: apiKeys.workspaceId,
      member: sql<boolean>`${workspaceMembers.id} IS NOT NULL`,
      plan: subscriptions.plan,
      memoryCount: subscriptions.memoryCount,
      memoryLimit: subscriptions.memoryLimit,
    })
    .from(apiKeys)
    .leftJoin(
      workspaceMembers,
      and(eq(workspaceMembers.userId, apiKeys.userId), eq(workspaceMembers.workspaceId, apiKeys.workspaceId)),
    )
    .leftJoin(subscriptions, eq(subscriptions.workspaceId, apiKeys.workspaceId))
    .where(eq(apiKeys.keyHash, keyHash))
    .limit(1);
  const duration = Math.round(performance.now() - start);

  if (!row) {
    logger.debug({ requestId, ip, duration }, "api key not found in database");
    return null;
  }
  if (!row.workspaceId) {
    logger.warn({ userId: row.userId, keyId: row.id }, "api key denied - missing workspace binding");
    return null;
  }
  if (!row.member) {
    logger.warn(
      { userId: row.userId, workspaceId: row.workspaceId, keyId: row.id },
      "api key denied - user is not a workspace member",
    );
    return null;
  }
  const plan =
    row.plan !== null && row.memoryCount !== null && row.memoryLimit !== null
      ? { plan: row.plan, memoryCount: row.memoryCount, memoryLimit: row.memoryLimit }
      : await getPlanUsage(row.userId, row.workspaceId);

  updateLastUsed(row.id).catch((err) => {
    logger.error(
      { keyId: row.id, errorMessage: err instanceof Error ? err.message : String(err) },
      "failed to update last used",
    );
  });
  logger.debug({ requestId, userId: row.userId, duration }, "api key validated");

  return {
    userId: row.userId,
    workspaceId: row.workspaceId,
    keyId: row.id,
    keyHash,
    plan: plan.plan,
    memoryCount: plan.memoryCount,
    memoryLimit: plan.memoryLimit,
  };
}

async function updateLastUsed(keyId: string): Promise<void> {
  await db
    .update(apiKeys)
    .set({ lastUsedAt: sql`NOW()` })
    .where(eq(apiKeys.id, keyId));
}
