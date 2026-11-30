-- Synced chat sessions (sync metadata only, never conversation text) and links from jobs and memories.
CREATE TABLE IF NOT EXISTS ingest_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  scope text NOT NULL DEFAULT '',
  session_key text NOT NULL,
  client text,
  project text,
  source text,
  chunks_queued integer NOT NULL DEFAULT 0,
  chunks_skipped integer NOT NULL DEFAULT 0,
  chunks_deferred integer NOT NULL DEFAULT 0,
  final_received boolean NOT NULL DEFAULT false,
  first_seen_at timestamp NOT NULL DEFAULT now(),
  last_seen_at timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS ingest_sessions_owner_key_uidx
  ON ingest_sessions (workspace_id, user_id, scope, session_key);
CREATE INDEX IF NOT EXISTS ingest_sessions_owner_last_seen_idx
  ON ingest_sessions (workspace_id, user_id, last_seen_at);

ALTER TABLE memory_sources ADD COLUMN IF NOT EXISTS ingest_session_id uuid
  REFERENCES ingest_sessions(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS memory_sources_ingest_session_idx ON memory_sources (ingest_session_id);

ALTER TABLE memories ADD COLUMN IF NOT EXISTS ingest_session_id uuid
  REFERENCES ingest_sessions(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS memories_ingest_session_idx ON memories (ingest_session_id);
