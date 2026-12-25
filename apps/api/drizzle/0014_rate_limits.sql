-- Rate-limit counters move from Redis to PostgreSQL. UNLOGGED: no WAL per request; the counters may be lost in a crash.
CREATE UNLOGGED TABLE IF NOT EXISTS rate_limits (
  key text PRIMARY KEY,
  count integer NOT NULL,
  reset_at timestamp with time zone NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_limits_reset_at_idx ON rate_limits (reset_at);
