import {
  pgTable,
  uuid,
  text,
  boolean,
  timestamp,
  integer,
  real,
  index,
  unique,
  uniqueIndex,
  pgEnum,
  vector,
  jsonb,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const memoryFeedbackTypeEnum = pgEnum("memory_feedback_type", [
  "helpful",
  "not_helpful",
  "outdated",
  "wrong",
]);

export const PLAN_LIMITS = {
  free: 300,
  hobby: 2000,
  pro: 10000,
  ultimate: 100000,
} as const;

export const CONTEXT_VAULT_LIMITS = {
  free: {
    workspaces: 1,
    documents: 5,
  },
  hobby: {
    workspaces: 5,
    documents: 25,
  },
  pro: {
    workspaces: 10,
    documents: 100,
  },
  ultimate: {
    workspaces: 50,
    documents: 500,
  },
} as const;

export type PlanType = keyof typeof PLAN_LIMITS;

// Subscription status for paid users
export type SubscriptionStatus =
  | "active"
  | "on_hold"
  | "cancelled"
  | "expired"
  | "failed";

// Note: Foreign keys to user table are managed via SQL migration
// to avoid cross-file import issues with drizzle-kit
export const subscriptions = pgTable("subscriptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: text("user_id").notNull(),
  workspaceId: uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" })
    .unique(),
  plan: text("plan").notNull().default("free"),
  memoryCount: integer("memory_count").notNull().default(0),
  memoryLimit: integer("memory_limit").notNull().default(300),
  // Dodo Payments fields (only populated for paid users)
  dodoCustomerId: text("dodo_customer_id"),
  dodoSubscriptionId: text("dodo_subscription_id"),
  status: text("status").notNull().default("active"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    keyPrefix: text("key_prefix").notNull(),
    keyHash: text("key_hash").notNull().unique(),
    name: text("name").notNull(),
    lastUsedAt: timestamp("last_used_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("api_keys_user_id_idx").on(table.userId),
    index("api_keys_workspace_id_idx").on(table.workspaceId),
    index("api_keys_user_workspace_idx").on(table.userId, table.workspaceId),
  ],
);

/**
 * One row per chat session synced by a plugin, hook or importer (`POST /api/memories/ingest`). Holds sync
 * metadata only, never the conversation text; memories extracted from it point back here.
 */
export const ingestSessions = pgTable(
  "ingest_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    scope: text("scope").notNull().default(""),
    // The app's own session id (segment suffixes like "#2" removed).
    sessionKey: text("session_key").notNull(),
    client: text("client"),
    project: text("project"),
    source: text("source"),
    chunksQueued: integer("chunks_queued").notNull().default(0),
    chunksSkipped: integer("chunks_skipped").notNull().default(0),
    chunksDeferred: integer("chunks_deferred").notNull().default(0),
    finalReceived: boolean("final_received").notNull().default(false),
    firstSeenAt: timestamp("first_seen_at").defaultNow().notNull(),
    lastSeenAt: timestamp("last_seen_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("ingest_sessions_owner_key_uidx").on(
      table.workspaceId,
      table.userId,
      table.scope,
      table.sessionKey,
    ),
    index("ingest_sessions_owner_last_seen_idx").on(
      table.workspaceId,
      table.userId,
      table.lastSeenAt,
    ),
  ],
);

export const memories = pgTable(
  "memories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
      workspaceId: uuid("workspace_id").references(() => workspaces.id, {
        onDelete: "cascade",
      }),
      vaultId: uuid("vault_id").references(() => vaults.id, {
        onDelete: "cascade",
      }),
    scope: text("scope"),
    memoryType: text("memory_type").notNull().default("member"),
    content: text("content").notNull(),
    embedding: vector("embedding", { dimensions: 1536 }).notNull(),
    category: text("category"),
    project: text("project"),
    source: text("source").notNull(),
    // App that wrote the memory (e.g. "claude-code", "chatgpt"), when known.
    client: text("client"),
    // null = normal memory; "handoff" = latest "in progress" note per project.
    kind: text("kind"),
    // Synced chat session this memory was learned from, when known.
    ingestSessionId: uuid("ingest_session_id").references(() => ingestSessions.id, {
      onDelete: "set null",
    }),
    isCurrent: boolean("is_current").default(true).notNull(),
    supersedesId: uuid("supersedes_id"),
    rootId: uuid("root_id"),
    version: integer("version").default(1).notNull(),
    deletedAt: timestamp("deleted_at"),
    validFrom: timestamp("valid_from"),
    validUntil: timestamp("valid_until"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    // `content_tsv` is created via raw SQL migration as a generated column.
    // Search queries reference it with `sql` template literals in memory.ts.
  },
  (table) => [
    index("memories_embedding_idx").using(
      "hnsw",
      table.embedding.op("vector_cosine_ops"),
    ),
    index("memories_user_current_idx").on(
      table.userId,
      table.isCurrent,
      table.deletedAt,
    ),
    index("memories_user_scope_current_idx").on(
      table.userId,
      table.scope,
      table.isCurrent,
      table.deletedAt,
    ),
    index("memories_user_scope_project_current_idx")
      .on(table.userId, table.scope, table.project)
      .where(sql`${table.isCurrent} = true AND ${table.deletedAt} IS NULL`),
    index("memories_workspace_scope_type_current_idx")
      .on(table.workspaceId, table.scope, table.memoryType)
      .where(sql`${table.isCurrent} = true AND ${table.deletedAt} IS NULL`),
    index("memories_workspace_member_current_idx")
      .on(table.workspaceId, table.userId, table.memoryType)
      .where(sql`${table.isCurrent} = true AND ${table.deletedAt} IS NULL`),
    index("memories_vault_scope_type_current_idx")
      .on(table.vaultId, table.scope, table.memoryType)
      .where(sql`${table.isCurrent} = true AND ${table.deletedAt} IS NULL`),
    index("memories_handoff_current_idx")
      .on(table.workspaceId, table.userId, table.project)
      .where(
        sql`${table.kind} = 'handoff' AND ${table.isCurrent} = true AND ${table.deletedAt} IS NULL`,
      ),
    index("memories_supersedes_idx").on(table.supersedesId),
    index("memories_ingest_session_idx").on(table.ingestSessionId),
    index("memories_root_idx").on(table.rootId),
    index("memories_valid_until_idx").on(table.validUntil),
  ],
);

export const projectCards = pgTable(
  "project_cards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    scope: text("scope").notNull().default(""),
    project: text("project").notNull(),
    content: text("content").notNull(),
    // "<count>:<newest created_at>" of the source memories; a different value means the card is stale.
    sourceSignature: text("source_signature").notNull(),
    generatedAt: timestamp("generated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("project_cards_owner_project_uidx").on(table.workspaceId, table.userId, table.scope, table.project),
  ],
);

export const memoryRebuildLog = pgTable(
  "memory_rebuild_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: text("run_id").notNull(),
    memoryId: uuid("memory_id").notNull(),
    // "retired" (marked not current) or "created" (new atomic memory split out of a retired note).
    action: text("action").notNull(),
    reason: text("reason"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [index("memory_rebuild_log_run_idx").on(table.runId)],
);

export const memorySources = pgTable(
  "memory_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
      workspaceId: uuid("workspace_id").references(() => workspaces.id, {
        onDelete: "cascade",
      }),
      vaultId: uuid("vault_id").references(() => vaults.id, {
        onDelete: "cascade",
      }),
    scope: text("scope"),
    project: text("project"),
    category: text("category"),
    source: text("source").notNull(),
    sourceType: text("source_type").notNull().default("text"),
    status: text("status").notNull().default("pending"),
    reservedSlots: integer("reserved_slots").notNull().default(0),
    title: text("title"),
    originalFilename: text("original_filename"),
    mimeType: text("mime_type"),
    storageKey: text("storage_key"),
    contentHash: text("content_hash"),
    parserVersion: text("parser_version"),
    chunkerVersion: text("chunker_version"),
    extractorVersion: text("extractor_version"),
    chunkCount: integer("chunk_count").notNull().default(0),
    extractedCount: integer("extracted_count").notNull().default(0),
    totalChunks: integer("total_chunks").notNull().default(0),
    processedChunks: integer("processed_chunks").notNull().default(0),
    processingPhase: text("processing_phase"),
    attempts: integer("attempts").notNull().default(0),
    lockedAt: timestamp("locked_at"),
    heartbeatAt: timestamp("heartbeat_at"),
    nextRunAt: timestamp("next_run_at"),
    payload: jsonb("payload").notNull(),
    // Synced chat session this transcript chunk belongs to (transcript jobs only).
    ingestSessionId: uuid("ingest_session_id").references(() => ingestSessions.id, {
      onDelete: "set null",
    }),
    error: text("error"),
    startedAt: timestamp("started_at"),
    completedAt: timestamp("completed_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("memory_sources_user_status_idx").on(table.userId, table.status),
    index("memory_sources_workspace_status_idx").on(
      table.workspaceId,
      table.status,
    ),
    index("memory_sources_status_created_idx").on(
      table.status,
      table.createdAt,
    ),
    index("memory_sources_content_hash_idx").on(
      table.workspaceId,
      table.contentHash,
    ),
    uniqueIndex("memory_sources_transcript_hash_uidx")
      .on(table.workspaceId, table.userId, table.contentHash)
      .where(
        sql`${table.vaultId} IS NULL AND ${table.contentHash} IS NOT NULL AND ${table.status} <> 'failed'`,
      ),
    index("memory_sources_workspace_phase_idx").on(
      table.workspaceId,
      table.processingPhase,
    ),
    index("memory_sources_vault_status_idx").on(table.vaultId, table.status),
    index("memory_sources_ingest_session_idx").on(table.ingestSessionId),
    index("memory_sources_workspace_vault_idx").on(
      table.workspaceId,
      table.vaultId,
    ),
  ],
);

export const memorySourceChunks = pgTable(
  "memory_source_chunks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => memorySources.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
      workspaceId: uuid("workspace_id").references(() => workspaces.id, {
        onDelete: "cascade",
      }),
      vaultId: uuid("vault_id").references(() => vaults.id, {
        onDelete: "cascade",
      }),
    scope: text("scope"),
    project: text("project"),
    chunkIndex: integer("chunk_index").notNull(),
    parentIndex: integer("parent_index").notNull().default(0),
    content: text("content").notNull(),
    contextualContent: text("contextual_content").notNull(),
    embedding: vector("embedding", { dimensions: 1536 }).notNull(),
    tokenCount: integer("token_count"),
    contentHash: text("content_hash"),
    pageNumber: integer("page_number"),
    sectionPath: text("section_path"),
    startOffset: integer("start_offset"),
    endOffset: integer("end_offset"),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    unique("memory_source_chunks_source_index_unique").on(
      table.sourceId,
      table.chunkIndex,
    ),
    index("memory_source_chunks_embedding_idx").using(
      "hnsw",
      table.embedding.op("vector_cosine_ops"),
    ),
    index("memory_source_chunks_user_scope_idx").on(
      table.userId,
      table.scope,
      table.project,
    ),
    index("memory_source_chunks_workspace_scope_idx").on(
      table.workspaceId,
      table.scope,
      table.project,
    ),
    index("memory_source_chunks_vault_scope_idx").on(
      table.vaultId,
      table.scope,
      table.project,
    ),
    index("memory_source_chunks_source_idx").on(table.sourceId),
  ],
);

export const memoryEvidence = pgTable(
  "memory_evidence",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    memoryId: uuid("memory_id")
      .notNull()
      .references(() => memories.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => memorySources.id, { onDelete: "cascade" }),
    chunkId: uuid("chunk_id")
      .notNull()
      .references(() => memorySourceChunks.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
      workspaceId: uuid("workspace_id").references(() => workspaces.id, {
        onDelete: "cascade",
      }),
      vaultId: uuid("vault_id").references(() => vaults.id, {
        onDelete: "cascade",
      }),
    scope: text("scope"),
    quote: text("quote"),
    confidence: real("confidence"),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    unique("memory_evidence_memory_chunk_unique").on(
      table.memoryId,
      table.chunkId,
    ),
    index("memory_evidence_memory_idx").on(table.memoryId),
    index("memory_evidence_chunk_idx").on(table.chunkId),
    index("memory_evidence_source_idx").on(table.sourceId),
    index("memory_evidence_workspace_scope_idx").on(
      table.workspaceId,
      table.scope,
    ),
    index("memory_evidence_vault_scope_idx").on(table.vaultId, table.scope),
  ],
);

export const memoryRelations = pgTable(
  "memory_relations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id"),
      workspaceId: uuid("workspace_id").references(() => workspaces.id, {
        onDelete: "cascade",
      }),
      vaultId: uuid("vault_id").references(() => vaults.id, {
        onDelete: "cascade",
      }),
    scope: text("scope"),
    sourceId: uuid("source_id").notNull(),
    targetId: uuid("target_id").notNull(),
    relationType: text("relation_type").notNull(),
    strength: real("strength"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("memory_relations_source_idx").on(table.sourceId),
    index("memory_relations_target_idx").on(table.targetId),
    index("memory_relations_workspace_scope_idx").on(
      table.workspaceId,
      table.scope,
    ),
    index("memory_relations_vault_scope_idx").on(table.vaultId, table.scope),
  ],
);

export const workspaces = pgTable(
  "workspaces",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique("workspaces_slug_key1"),
    createdByUserId: text("created_by_user_id").notNull(),
    billingOwnerUserId: text("billing_owner_user_id").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("workspaces_created_by_idx").on(table.createdByUserId),
    index("workspaces_billing_owner_idx").on(table.billingOwnerUserId),
  ],
);

export const vaults = pgTable(
  "vaults",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    createdByUserId: text("created_by_user_id").notNull(),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("vaults_workspace_idx").on(table.workspaceId),
    uniqueIndex("vaults_workspace_slug_unique").on(
      table.workspaceId,
      table.slug,
    ),
    uniqueIndex("vaults_workspace_default_unique")
      .on(table.workspaceId)
      .where(sql`${table.isDefault} = true`),
  ],
);

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    role: text("role").notNull().default("member"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    unique("workspace_members_workspace_user_new_unique").on(
      table.workspaceId,
      table.userId,
    ),
    index("workspace_members_user_idx").on(table.userId),
    index("workspace_members_workspace_idx").on(table.workspaceId),
  ],
);

export const mcpWorkspaceSelections = pgTable(
  "mcp_workspace_selections",
  {
    userId: text("user_id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [index("mcp_workspace_selections_workspace_idx").on(table.workspaceId)],
);

export const workspaceInvitations = pgTable(
  "workspace_invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").notNull().default("member"),
    tokenHash: text("token_hash").notNull().unique("workspace_invitations_token_hash_key1"),
    invitedByUserId: text("invited_by_user_id").notNull(),
    acceptedByUserId: text("accepted_by_user_id"),
    expiresAt: timestamp("expires_at").notNull(),
    acceptedAt: timestamp("accepted_at"),
    revokedAt: timestamp("revoked_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("workspace_invitations_workspace_idx").on(table.workspaceId),
    index("workspace_invitations_email_idx").on(table.email),
  ],
);

export const memoryFeedback = pgTable(
  "memory_feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    memoryId: uuid("memory_id")
      .notNull()
      .references(() => memories.id),
    userId: text("user_id").notNull(),
    type: memoryFeedbackTypeEnum("type").notNull(),
    context: text("context"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("memory_feedback_memory_idx").on(table.memoryId),
    index("memory_feedback_user_idx").on(table.userId),
  ],
);

export type SubscriptionRow = typeof subscriptions.$inferSelect;
export type NewSubscriptionRow = typeof subscriptions.$inferInsert;
export type ApiKeyRow = typeof apiKeys.$inferSelect;
export type NewApiKeyRow = typeof apiKeys.$inferInsert;
export type MemoryRow = typeof memories.$inferSelect;
export type NewMemoryRow = typeof memories.$inferInsert;
export type MemorySourceRow = typeof memorySources.$inferSelect;
export type NewMemorySourceRow = typeof memorySources.$inferInsert;
export type MemorySourceChunkRow = typeof memorySourceChunks.$inferSelect;
export type NewMemorySourceChunkRow = typeof memorySourceChunks.$inferInsert;
export type MemoryEvidenceRow = typeof memoryEvidence.$inferSelect;
export type NewMemoryEvidenceRow = typeof memoryEvidence.$inferInsert;
export type MemoryRelationRow = typeof memoryRelations.$inferSelect;
export type NewMemoryRelationRow = typeof memoryRelations.$inferInsert;
export type MemoryFeedbackRow = typeof memoryFeedback.$inferSelect;
export type NewMemoryFeedbackRow = typeof memoryFeedback.$inferInsert;
export type WorkspaceRow = typeof workspaces.$inferSelect;
export type NewWorkspaceRow = typeof workspaces.$inferInsert;
export type VaultRow = typeof vaults.$inferSelect;
export type NewVaultRow = typeof vaults.$inferInsert;
export type WorkspaceMemberRow = typeof workspaceMembers.$inferSelect;
export type NewWorkspaceMemberRow = typeof workspaceMembers.$inferInsert;
export type WorkspaceInvitationRow = typeof workspaceInvitations.$inferSelect;
export type NewWorkspaceInvitationRow =
  typeof workspaceInvitations.$inferInsert;

export const waitlist = pgTable("waitlist", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  source: text("source").notNull(),
  referrer: text("referrer"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type WaitlistRow = typeof waitlist.$inferSelect;
export type NewWaitlistRow = typeof waitlist.$inferInsert;

/** Request counters for rate limiting. UNLOGGED in the database (see its migration): fast, and fine to lose in a crash. */
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").primaryKey(),
    count: integer("count").notNull(),
    resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("rate_limits_reset_at_idx").on(table.resetAt)],
);
