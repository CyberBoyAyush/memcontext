-- 0008 renamed the indexed tables and columns but kept the old index names.
-- Keep the existing access paths and free their names for the actual workspace indexes.
ALTER INDEX IF EXISTS "workspace_invitations_workspace_idx" RENAME TO "old_vault_invitations_workspace_idx";--> statement-breakpoint
ALTER INDEX IF EXISTS "workspace_invitations_email_idx" RENAME TO "old_vault_invitations_email_idx";--> statement-breakpoint
ALTER INDEX IF EXISTS "workspace_invitations_token_hash_idx" RENAME TO "old_vault_invitations_token_hash_idx";--> statement-breakpoint
ALTER INDEX IF EXISTS "workspace_members_user_idx" RENAME TO "old_vault_members_user_idx";--> statement-breakpoint
ALTER INDEX IF EXISTS "workspace_members_workspace_idx" RENAME TO "old_vault_members_workspace_idx";--> statement-breakpoint
ALTER INDEX IF EXISTS "workspaces_created_by_idx" RENAME TO "vaults_created_by_idx";--> statement-breakpoint
ALTER INDEX IF EXISTS "memories_workspace_scope_type_current_idx" RENAME TO "legacy_memories_vault_scope_type_current_idx";--> statement-breakpoint
ALTER INDEX IF EXISTS "memory_evidence_workspace_scope_idx" RENAME TO "legacy_memory_evidence_vault_scope_idx";--> statement-breakpoint
ALTER INDEX IF EXISTS "memory_relations_workspace_scope_idx" RENAME TO "legacy_memory_relations_vault_scope_idx";--> statement-breakpoint
ALTER INDEX IF EXISTS "memory_source_chunks_workspace_scope_idx" RENAME TO "legacy_memory_source_chunks_vault_scope_idx";--> statement-breakpoint
ALTER INDEX IF EXISTS "memory_sources_workspace_status_idx" RENAME TO "legacy_memory_sources_vault_status_idx";--> statement-breakpoint
ALTER INDEX IF EXISTS "memory_sources_content_hash_idx" RENAME TO "memory_sources_vault_content_hash_idx";--> statement-breakpoint
ALTER INDEX IF EXISTS "memory_sources_workspace_phase_idx" RENAME TO "memory_sources_vault_phase_idx";--> statement-breakpoint
CREATE INDEX "workspace_invitations_workspace_idx" ON "workspace_invitations" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "workspace_invitations_email_idx" ON "workspace_invitations" USING btree ("email");--> statement-breakpoint
CREATE INDEX "workspace_members_user_idx" ON "workspace_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "workspace_members_workspace_idx" ON "workspace_members" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "workspaces_created_by_idx" ON "workspaces" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "workspaces_billing_owner_idx" ON "workspaces" USING btree ("billing_owner_user_id");--> statement-breakpoint
CREATE INDEX "memories_workspace_scope_type_current_idx" ON "memories" USING btree ("workspace_id","scope","memory_type") WHERE "memories"."is_current" = true AND "memories"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "memory_evidence_workspace_scope_idx" ON "memory_evidence" USING btree ("workspace_id","scope");--> statement-breakpoint
CREATE INDEX "memory_relations_workspace_scope_idx" ON "memory_relations" USING btree ("workspace_id","scope");--> statement-breakpoint
CREATE INDEX "memory_source_chunks_workspace_scope_idx" ON "memory_source_chunks" USING btree ("workspace_id","scope","project");--> statement-breakpoint
CREATE INDEX "memory_sources_workspace_status_idx" ON "memory_sources" USING btree ("workspace_id","status");--> statement-breakpoint
CREATE INDEX "memory_sources_content_hash_idx" ON "memory_sources" USING btree ("workspace_id","content_hash");--> statement-breakpoint
CREATE INDEX "memory_sources_workspace_phase_idx" ON "memory_sources" USING btree ("workspace_id","processing_phase");--> statement-breakpoint
-- Acquire the stronger default-change locks last. No existing row needs an update.
ALTER TABLE "memories" ALTER COLUMN "memory_type" SET DEFAULT 'member';--> statement-breakpoint
ALTER TABLE "vaults" ALTER COLUMN "is_default" SET DEFAULT false;
