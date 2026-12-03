-- Project cards: a short, regenerated summary of each project's durable memories (stack, commands, conventions,
-- decisions, gotchas), injected at session start.
CREATE TABLE IF NOT EXISTS project_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  scope text NOT NULL DEFAULT '',
  project text NOT NULL,
  content text NOT NULL,
  -- "<count>:<newest created_at>" of the memories the card was built from; a change means the card is stale.
  source_signature text NOT NULL,
  generated_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS project_cards_owner_project_uidx
  ON project_cards (workspace_id, user_id, scope, project);

-- One row per memory a store-rebuild run retired or created, so a run can be reverted exactly.
CREATE TABLE IF NOT EXISTS memory_rebuild_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id text NOT NULL,
  memory_id uuid NOT NULL,
  action text NOT NULL,
  reason text,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS memory_rebuild_log_run_idx ON memory_rebuild_log (run_id);
