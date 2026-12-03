import { logger } from "../lib/logger.js";

/**
 * Runs `poll` repeatedly: every `minMs` while it finds work, backing off (doubling) to `maxMs` while idle, so an
 * idle server stops querying the database every second. Jobs enqueued in this process are still picked up at once
 * (callers kick their worker directly); the backoff only delays jobs left by another replica or a crash.
 */
export function startAdaptivePoll(name: string, poll: () => Promise<boolean>, minMs: number, maxMs: number): void {
  let delay = minMs;
  const tick = async () => {
    let worked = false;
    try {
      worked = await poll();
    } catch (error) {
      worked = false;
      logger.error({ worker: name, errorMessage: error instanceof Error ? error.message : String(error) }, "worker poll failed");
    }
    delay = worked ? minMs : Math.min(maxMs, delay * 2);
    setTimeout(() => void tick(), delay).unref();
  };
  void tick();
}
