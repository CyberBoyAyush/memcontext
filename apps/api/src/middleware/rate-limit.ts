import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { lt, sql } from "drizzle-orm";
import { db, rateLimits } from "../db/index.js";
import { logger } from "../lib/logger.js";
import type { PlanType } from "../db/schema.js";
import type { EitherAuthContext } from "./either-auth.js";
import { getPlanUsage } from "../services/subscription.js";
import { requireWorkspaceMember } from "../services/workspace.js";

interface RateLimitConfig {
  windowMs: number;
  max: number;
  keyPrefix: string;
}

const RATE_LIMIT_CONFIGS = {
  saveMemory: { windowMs: 60_000, max: 30, keyPrefix: "rl:save:" },
  searchMemory: { windowMs: 60_000, max: 60, keyPrefix: "rl:search:" },
  feedback: { windowMs: 60_000, max: 30, keyPrefix: "rl:feedback:" },
  health: { windowMs: 60_000, max: 60, keyPrefix: "rl:health:" },
  global: { windowMs: 60_000, max: 3_000, keyPrefix: "rl:global:" },
  waitlist: { windowMs: 3_600_000, max: 5, keyPrefix: "rl:waitlist:" },
} as const;

const PLAN_RATE_LIMITS: Record<
  PlanType,
  { saveMemory: number; searchMemory: number; feedback: number }
> = {
  free: { saveMemory: 30, searchMemory: 60, feedback: 30 },
  hobby: { saveMemory: 100, searchMemory: 200, feedback: 60 },
  pro: { saveMemory: 300, searchMemory: 600, feedback: 120 },
  ultimate: { saveMemory: 1_000, searchMemory: 2_000, feedback: 300 },
};

/** Fixed-window counter in PostgreSQL: one atomic upsert, exact across API instances. */
async function checkRateLimit(
  key: string,
  config: RateLimitConfig,
): Promise<{ allowed: boolean; remaining: number; resetAt: number }> {
  const now = Date.now();
  const resetAt = (Math.floor(now / config.windowMs) + 1) * config.windowMs;
  const windowEnd = new Date(resetAt);

  try {
    const [{ count }] = await db
      .insert(rateLimits)
      .values({ key: `${config.keyPrefix}${key}`, count: 1, resetAt: windowEnd })
      .onConflictDoUpdate({
        target: rateLimits.key,
        set: {
          count: sql`CASE WHEN ${rateLimits.resetAt} < excluded.reset_at THEN 1 ELSE ${rateLimits.count} + 1 END`,
          resetAt: sql`GREATEST(${rateLimits.resetAt}, excluded.reset_at)`,
        },
      })
      .returning({ count: rateLimits.count });
    return { allowed: count <= config.max, remaining: Math.max(0, config.max - count), resetAt };
  } catch (error) {
    // A failing counter must not take the API down with it.
    logger.error(
      { rateLimitKey: key.substring(0, 20), errorMessage: error instanceof Error ? error.message : String(error) },
      "rate limit check failed, allowing request",
    );
    return { allowed: true, remaining: config.max, resetAt };
  }
}

/** Deletes counters of past windows (one row per user or IP remains only while it is active). */
export function startRateLimitCleanup() {
  setInterval(() => {
    db.delete(rateLimits)
      .where(lt(rateLimits.resetAt, new Date()))
      .catch((error: unknown) => {
        logger.warn({ errorMessage: error instanceof Error ? error.message : String(error) }, "rate limit cleanup failed");
      });
  }, 10 * 60_000).unref();
}

function getClientIdentifier(
  c: Parameters<Parameters<typeof createMiddleware>[0]>[0],
): string {
  const apiKey = c.req.header("X-API-Key");
  if (apiKey) {
    return `key:${apiKey.slice(0, 16)}`;
  }

  const forwarded = c.req.header("X-Forwarded-For");
  if (forwarded) {
    return `ip:${forwarded.split(",")[0].trim()}`;
  }

  return "ip:unknown";
}

function getIpIdentifier(
  c: Parameters<Parameters<typeof createMiddleware>[0]>[0],
): string {
  const trustedIp =
    c.req.header("CF-Connecting-IP") || c.req.header("True-Client-IP");
  if (trustedIp) {
    return `ip:${trustedIp.trim()}`;
  }

  const forwarded = c.req.header("X-Forwarded-For");
  if (forwarded) {
    return `ip:${forwarded.split(",")[0].trim()}`;
  }

  const realIp = c.req.header("X-Real-IP");
  if (realIp) {
    return `ip:${realIp.trim()}`;
  }

  return "ip:unknown";
}

export function createRateLimiter(configKey: keyof typeof RATE_LIMIT_CONFIGS) {
  const config = RATE_LIMIT_CONFIGS[configKey];

  return createMiddleware(async (c, next) => {
    const identifier =
      configKey === "global" ? getIpIdentifier(c) : getClientIdentifier(c);
    const requestId = c.get("requestId") || "unknown";

    const start = performance.now();
    const result = await checkRateLimit(identifier, config);
    const duration = Math.round(performance.now() - start);

    c.header("X-RateLimit-Limit", config.max.toString());
    c.header("X-RateLimit-Remaining", result.remaining.toString());
    c.header("X-RateLimit-Reset", result.resetAt.toString());

    if (!result.allowed) {
      const retryAfter = Math.ceil((result.resetAt - Date.now()) / 1000);

      logger.warn(
        {
          requestId,
          rateLimitType: configKey,
          rateLimitKey: identifier.substring(0, 20),
          limit: config.max,
          remaining: 0,
          resetAt: result.resetAt,
          retryAfter,
          duration,
        },
        "rate limit exceeded",
      );

      throw new HTTPException(429, {
        message: `Rate limit exceeded. Try again in ${retryAfter} seconds.`,
      });
    }

    logger.debug(
      {
        requestId,
        rateLimitType: configKey,
        remaining: result.remaining,
        duration,
      },
      "rate limit check passed",
    );

    await next();
  });
}

function getValidatedWorkspaceId(
  c: Parameters<Parameters<typeof createMiddleware>[0]>[0],
): string | undefined {
  const request = c.req as unknown as {
    valid: (target: "json" | "query") => unknown;
  };

  for (const target of ["json", "query"] as const) {
    try {
      const value = request.valid(target) as { workspaceId?: string } | undefined;
      if (value?.workspaceId) return value.workspaceId;
    } catch {
      // Not every route validates both locations before rate limiting.
    }
  }
  return undefined;
}

async function getEffectiveRateLimitContext(
  auth: EitherAuthContext | undefined,
  c: Parameters<Parameters<typeof createMiddleware>[0]>[0],
) {
  if (!auth) {
    return { plan: undefined, workspaceId: undefined };
  }

  if (auth.authType !== "session") {
    return { plan: auth.plan, workspaceId: auth.workspaceId };
  }

  const workspaceId = getValidatedWorkspaceId(c) ?? auth.workspaceId;
  if (workspaceId === auth.workspaceId) {
    return { plan: auth.plan, workspaceId };
  }

  await requireWorkspaceMember(auth.userId, workspaceId);
  const subscription = await getPlanUsage(auth.userId, workspaceId);
  return { plan: subscription.plan, workspaceId };
}

function getPlanAwareConfig(
  configKey: "saveMemory" | "searchMemory" | "feedback",
  plan: string | undefined,
): RateLimitConfig {
  const planLimits =
    PLAN_RATE_LIMITS[(plan as PlanType) || "free"] ?? PLAN_RATE_LIMITS.free;
  return {
    ...RATE_LIMIT_CONFIGS[configKey],
    max: planLimits[configKey],
  };
}

export function createPlanAwareRateLimiter(
  configKey: "saveMemory" | "searchMemory" | "feedback",
) {
  return createMiddleware(async (c, next) => {
    const auth = c.get("auth") as EitherAuthContext | undefined;
    const context = await getEffectiveRateLimitContext(auth, c);
    const config = getPlanAwareConfig(configKey, context.plan);
    const identifier = auth?.userId
      ? `user:${auth.userId}:workspace:${context.workspaceId ?? "default"}`
      : getClientIdentifier(c);
    const requestId = c.get("requestId") || "unknown";

    const start = performance.now();
    const result = await checkRateLimit(identifier, config);
    const duration = Math.round(performance.now() - start);

    c.header("X-RateLimit-Limit", config.max.toString());
    c.header("X-RateLimit-Remaining", result.remaining.toString());
    c.header("X-RateLimit-Reset", result.resetAt.toString());

    if (!result.allowed) {
      const retryAfter = Math.ceil((result.resetAt - Date.now()) / 1000);

      logger.warn(
        {
          requestId,
          rateLimitType: configKey,
          rateLimitKey: identifier.substring(0, 20),
          plan: context.plan ?? "free",
          limit: config.max,
          remaining: 0,
          resetAt: result.resetAt,
          retryAfter,
          duration,
        },
        "rate limit exceeded",
      );

      throw new HTTPException(429, {
        message: `Rate limit exceeded. Try again in ${retryAfter} seconds.`,
      });
    }

    logger.debug(
      {
        requestId,
        rateLimitType: configKey,
        plan: context.plan ?? "free",
        remaining: result.remaining,
        duration,
      },
      "rate limit check passed",
    );

    await next();
  });
}

export const rateLimitSaveMemory = createPlanAwareRateLimiter("saveMemory");
export const rateLimitSearchMemory = createPlanAwareRateLimiter("searchMemory");
export const rateLimitFeedback = createPlanAwareRateLimiter("feedback");
export const rateLimitHealth = createRateLimiter("health");
export const rateLimitGlobal = createRateLimiter("global");
export const rateLimitWaitlist = createRateLimiter("waitlist");
