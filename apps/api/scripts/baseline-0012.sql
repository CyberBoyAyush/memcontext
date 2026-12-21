-- Schema only, PostgreSQL 18.7. Includes the migration ledger through 0012.
CREATE SCHEMA drizzle;

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;

CREATE TYPE public.memory_feedback_type AS ENUM (
    'helpful',
    'not_helpful',
    'outdated',
    'wrong'
);

CREATE TABLE drizzle.__drizzle_migrations (
    id integer NOT NULL,
    hash text NOT NULL,
    created_at bigint
);

CREATE SEQUENCE drizzle.__drizzle_migrations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE drizzle.__drizzle_migrations_id_seq OWNED BY drizzle.__drizzle_migrations.id;

CREATE TABLE public.account (
    id text NOT NULL,
    account_id text NOT NULL,
    provider_id text NOT NULL,
    user_id text NOT NULL,
    access_token text,
    refresh_token text,
    id_token text,
    access_token_expires_at timestamp without time zone,
    refresh_token_expires_at timestamp without time zone,
    scope text,
    password text,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone NOT NULL
);

CREATE TABLE public.api_keys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    key_prefix text NOT NULL,
    key_hash text NOT NULL,
    name text NOT NULL,
    last_used_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    workspace_id uuid NOT NULL
);

CREATE TABLE public.ingest_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    workspace_id uuid NOT NULL,
    scope text DEFAULT ''::text NOT NULL,
    session_key text NOT NULL,
    client text,
    project text,
    source text,
    chunks_queued integer DEFAULT 0 NOT NULL,
    chunks_skipped integer DEFAULT 0 NOT NULL,
    chunks_deferred integer DEFAULT 0 NOT NULL,
    final_received boolean DEFAULT false NOT NULL,
    first_seen_at timestamp without time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.jwks (
    id text NOT NULL,
    public_key text NOT NULL,
    private_key text NOT NULL,
    created_at timestamp without time zone NOT NULL,
    expires_at timestamp without time zone,
    alg text,
    crv text
);

CREATE TABLE public.legacy_oauth_access_token (
    id text NOT NULL,
    access_token text NOT NULL,
    refresh_token text NOT NULL,
    access_token_expires_at timestamp without time zone NOT NULL,
    refresh_token_expires_at timestamp without time zone NOT NULL,
    client_id text NOT NULL,
    user_id text,
    scopes text NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.legacy_oauth_application (
    id text NOT NULL,
    name text NOT NULL,
    icon text,
    metadata text,
    client_id text NOT NULL,
    client_secret text,
    redirect_urls text NOT NULL,
    type text NOT NULL,
    disabled boolean DEFAULT false NOT NULL,
    user_id text,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.legacy_oauth_consent (
    id text NOT NULL,
    client_id text NOT NULL,
    user_id text NOT NULL,
    scopes text NOT NULL,
    consent_given boolean NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.mcp_workspace_selections (
    user_id text NOT NULL,
    workspace_id uuid NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.memories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    content text NOT NULL,
    embedding public.vector(1536) NOT NULL,
    category text,
    project text,
    source text NOT NULL,
    is_current boolean DEFAULT true NOT NULL,
    supersedes_id uuid,
    root_id uuid,
    version integer DEFAULT 1 NOT NULL,
    deleted_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    valid_from timestamp without time zone,
    valid_until timestamp without time zone,
    content_tsv tsvector GENERATED ALWAYS AS (to_tsvector('english'::regconfig, COALESCE(content, ''::text))) STORED,
    scope text,
    vault_id uuid,
    memory_type text DEFAULT 'user'::text NOT NULL,
    workspace_id uuid,
    client text,
    kind text,
    ingest_session_id uuid
);

CREATE TABLE public.memory_evidence (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    memory_id uuid NOT NULL,
    source_id uuid NOT NULL,
    chunk_id uuid NOT NULL,
    user_id text NOT NULL,
    vault_id uuid,
    scope text,
    quote text,
    confidence real,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    workspace_id uuid
);

CREATE TABLE public.memory_feedback (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    memory_id uuid NOT NULL,
    user_id text NOT NULL,
    type public.memory_feedback_type NOT NULL,
    context text,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.memory_rebuild_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    run_id text NOT NULL,
    memory_id uuid NOT NULL,
    action text NOT NULL,
    reason text,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.memory_relations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    source_id uuid NOT NULL,
    target_id uuid NOT NULL,
    relation_type text NOT NULL,
    strength real,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    user_id text,
    vault_id uuid,
    scope text,
    workspace_id uuid
);

CREATE TABLE public.memory_source_chunks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    source_id uuid NOT NULL,
    user_id text NOT NULL,
    vault_id uuid,
    scope text,
    project text,
    chunk_index integer NOT NULL,
    parent_index integer DEFAULT 0 NOT NULL,
    content text NOT NULL,
    contextual_content text NOT NULL,
    embedding public.vector(1536) NOT NULL,
    token_count integer,
    content_hash text,
    page_number integer,
    section_path text,
    start_offset integer,
    end_offset integer,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    memory_source_chunks_content_tsv tsvector GENERATED ALWAYS AS (to_tsvector('english'::regconfig, ((COALESCE(contextual_content, ''::text) || ' '::text) || COALESCE(content, ''::text)))) STORED,
    workspace_id uuid
);

CREATE TABLE public.memory_sources (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    scope text,
    project text,
    category text,
    source text NOT NULL,
    source_type text DEFAULT 'text'::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    reserved_slots integer DEFAULT 0 NOT NULL,
    payload jsonb NOT NULL,
    error text,
    started_at timestamp without time zone,
    completed_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    vault_id uuid,
    title text,
    original_filename text,
    mime_type text,
    storage_key text,
    content_hash text,
    parser_version text,
    chunker_version text,
    extractor_version text,
    chunk_count integer DEFAULT 0 NOT NULL,
    extracted_count integer DEFAULT 0 NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    locked_at timestamp without time zone,
    next_run_at timestamp without time zone,
    total_chunks integer DEFAULT 0 NOT NULL,
    processed_chunks integer DEFAULT 0 NOT NULL,
    processing_phase text,
    heartbeat_at timestamp without time zone,
    workspace_id uuid,
    ingest_session_id uuid
);

CREATE TABLE public.oauth_access_token (
    id text NOT NULL,
    token text NOT NULL,
    client_id text NOT NULL,
    session_id text,
    user_id text,
    reference_id text,
    authorization_code_id text,
    resources text[],
    requested_user_info_claims text[],
    refresh_id text,
    expires_at timestamp without time zone NOT NULL,
    created_at timestamp without time zone NOT NULL,
    revoked timestamp without time zone,
    confirmation jsonb,
    scopes text[] NOT NULL
);

CREATE TABLE public.oauth_client (
    id text NOT NULL,
    client_id text NOT NULL,
    client_secret text,
    client_discovery_id text,
    disabled boolean DEFAULT false,
    skip_consent boolean,
    enable_end_session boolean,
    subject_type text,
    scopes text[],
    client_credentials_scopes text[] DEFAULT '{}'::text[],
    user_id text,
    created_at timestamp without time zone,
    updated_at timestamp without time zone,
    name text,
    uri text,
    icon text,
    contacts text[],
    tos text,
    policy text,
    software_id text,
    software_version text,
    software_statement text,
    redirect_uris text[] NOT NULL,
    post_logout_redirect_uris text[],
    backchannel_logout_uri text,
    backchannel_logout_session_required boolean,
    token_endpoint_auth_method text,
    application_type text,
    jwks text,
    jwks_uri text,
    grant_types text[],
    response_types text[],
    require_pkce boolean,
    dpop_bound_access_tokens boolean DEFAULT false,
    reference_id text,
    metadata jsonb
);

CREATE TABLE public.oauth_client_assertion (
    id text NOT NULL,
    expires_at timestamp without time zone NOT NULL
);

CREATE TABLE public.oauth_client_resource (
    id text NOT NULL,
    client_id text NOT NULL,
    resource_id text NOT NULL,
    metadata jsonb,
    created_at timestamp without time zone
);

CREATE TABLE public.oauth_consent (
    id text NOT NULL,
    client_id text NOT NULL,
    user_id text,
    reference_id text,
    resources text[],
    requested_user_info_claims text[],
    scopes text[] NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);

CREATE TABLE public.oauth_refresh_token (
    id text NOT NULL,
    token text NOT NULL,
    client_id text NOT NULL,
    session_id text,
    user_id text NOT NULL,
    reference_id text,
    authorization_code_id text,
    resources text[],
    requested_user_info_claims text[],
    expires_at timestamp without time zone NOT NULL,
    created_at timestamp without time zone NOT NULL,
    revoked timestamp without time zone,
    rotated_at timestamp without time zone,
    rotation_replay_response text,
    rotation_replay_expires_at timestamp without time zone,
    auth_time timestamp without time zone,
    confirmation jsonb,
    scopes text[] NOT NULL
);

CREATE TABLE public.oauth_resource (
    id text NOT NULL,
    identifier text NOT NULL,
    name text NOT NULL,
    access_token_ttl integer,
    refresh_token_ttl integer,
    signing_algorithm text,
    signing_key_id text,
    allowed_scopes text[],
    custom_claims jsonb,
    dpop_bound_access_tokens_required boolean DEFAULT false,
    disabled boolean DEFAULT false,
    created_at timestamp without time zone,
    updated_at timestamp without time zone,
    policy_version integer DEFAULT 1,
    metadata jsonb
);

CREATE TABLE public.old_vault_invitations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    email text NOT NULL,
    role text DEFAULT 'member'::text NOT NULL,
    token_hash text NOT NULL,
    invited_by_user_id text NOT NULL,
    accepted_by_user_id text,
    expires_at timestamp without time zone NOT NULL,
    accepted_at timestamp without time zone,
    revoked_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.old_vault_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    user_id text NOT NULL,
    role text DEFAULT 'member'::text NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.project_cards (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    workspace_id uuid NOT NULL,
    scope text DEFAULT ''::text NOT NULL,
    project text NOT NULL,
    content text NOT NULL,
    source_signature text NOT NULL,
    generated_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.session (
    id text NOT NULL,
    expires_at timestamp without time zone NOT NULL,
    token text NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone NOT NULL,
    ip_address text,
    user_agent text,
    user_id text NOT NULL
);

CREATE TABLE public.subscriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    plan text DEFAULT 'free'::text NOT NULL,
    memory_count integer DEFAULT 0 NOT NULL,
    memory_limit integer DEFAULT 300 NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    dodo_customer_id text,
    dodo_subscription_id text,
    status text DEFAULT 'active'::text NOT NULL,
    workspace_id uuid NOT NULL
);

CREATE TABLE public."user" (
    id text NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    email_verified boolean DEFAULT false NOT NULL,
    image text,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    role text DEFAULT 'user'::text NOT NULL,
    dodo_customer_id text
);

CREATE TABLE public.vaults (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    created_by_user_id text NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    workspace_id uuid NOT NULL,
    is_default boolean DEFAULT true NOT NULL
);

CREATE TABLE public.verification (
    id text NOT NULL,
    identifier text NOT NULL,
    value text NOT NULL,
    expires_at timestamp without time zone NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.waitlist (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    source text NOT NULL,
    referrer text,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.workspace_invitations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    email text NOT NULL,
    role text DEFAULT 'member'::text NOT NULL,
    token_hash text NOT NULL,
    invited_by_user_id text NOT NULL,
    accepted_by_user_id text,
    expires_at timestamp without time zone NOT NULL,
    accepted_at timestamp without time zone,
    revoked_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.workspace_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    user_id text NOT NULL,
    role text DEFAULT 'member'::text NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.workspaces (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    created_by_user_id text NOT NULL,
    billing_owner_user_id text NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY drizzle.__drizzle_migrations ALTER COLUMN id SET DEFAULT nextval('drizzle.__drizzle_migrations_id_seq'::regclass);

ALTER TABLE ONLY drizzle.__drizzle_migrations
    ADD CONSTRAINT __drizzle_migrations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.account
    ADD CONSTRAINT account_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.api_keys
    ADD CONSTRAINT api_keys_key_hash_unique UNIQUE (key_hash);

ALTER TABLE ONLY public.api_keys
    ADD CONSTRAINT api_keys_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ingest_sessions
    ADD CONSTRAINT ingest_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.jwks
    ADD CONSTRAINT jwks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.legacy_oauth_access_token
    ADD CONSTRAINT legacy_oauth_access_token_access_token_key UNIQUE (access_token);

ALTER TABLE ONLY public.legacy_oauth_access_token
    ADD CONSTRAINT legacy_oauth_access_token_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.legacy_oauth_access_token
    ADD CONSTRAINT legacy_oauth_access_token_refresh_token_key UNIQUE (refresh_token);

ALTER TABLE ONLY public.legacy_oauth_application
    ADD CONSTRAINT legacy_oauth_application_client_id_key UNIQUE (client_id);

ALTER TABLE ONLY public.legacy_oauth_application
    ADD CONSTRAINT legacy_oauth_application_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.legacy_oauth_consent
    ADD CONSTRAINT legacy_oauth_consent_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mcp_workspace_selections
    ADD CONSTRAINT mcp_workspace_selections_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.memories
    ADD CONSTRAINT memories_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.memory_evidence
    ADD CONSTRAINT memory_evidence_memory_chunk_unique UNIQUE (memory_id, chunk_id);

ALTER TABLE ONLY public.memory_evidence
    ADD CONSTRAINT memory_evidence_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.memory_feedback
    ADD CONSTRAINT memory_feedback_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.memory_rebuild_log
    ADD CONSTRAINT memory_rebuild_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.memory_relations
    ADD CONSTRAINT memory_relations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.memory_source_chunks
    ADD CONSTRAINT memory_source_chunks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.memory_source_chunks
    ADD CONSTRAINT memory_source_chunks_source_index_unique UNIQUE (source_id, chunk_index);

ALTER TABLE ONLY public.memory_sources
    ADD CONSTRAINT memory_sources_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.oauth_access_token
    ADD CONSTRAINT oauth_access_token_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.oauth_access_token
    ADD CONSTRAINT oauth_access_token_token_unique UNIQUE (token);

ALTER TABLE ONLY public.oauth_client_assertion
    ADD CONSTRAINT oauth_client_assertion_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.oauth_client
    ADD CONSTRAINT oauth_client_client_id_unique UNIQUE (client_id);

ALTER TABLE ONLY public.oauth_client
    ADD CONSTRAINT oauth_client_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.oauth_client_resource
    ADD CONSTRAINT oauth_client_resource_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.oauth_consent
    ADD CONSTRAINT oauth_consent_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.oauth_refresh_token
    ADD CONSTRAINT oauth_refresh_token_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.oauth_refresh_token
    ADD CONSTRAINT oauth_refresh_token_token_unique UNIQUE (token);

ALTER TABLE ONLY public.oauth_resource
    ADD CONSTRAINT oauth_resource_identifier_unique UNIQUE (identifier);

ALTER TABLE ONLY public.oauth_resource
    ADD CONSTRAINT oauth_resource_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.project_cards
    ADD CONSTRAINT project_cards_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.session
    ADD CONSTRAINT session_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.session
    ADD CONSTRAINT session_token_unique UNIQUE (token);

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public."user"
    ADD CONSTRAINT user_email_unique UNIQUE (email);

ALTER TABLE ONLY public."user"
    ADD CONSTRAINT user_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.verification
    ADD CONSTRAINT verification_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.waitlist
    ADD CONSTRAINT waitlist_email_unique UNIQUE (email);

ALTER TABLE ONLY public.waitlist
    ADD CONSTRAINT waitlist_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.old_vault_invitations
    ADD CONSTRAINT workspace_invitations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.workspace_invitations
    ADD CONSTRAINT workspace_invitations_pkey1 PRIMARY KEY (id);

ALTER TABLE ONLY public.old_vault_invitations
    ADD CONSTRAINT workspace_invitations_token_hash_key UNIQUE (token_hash);

ALTER TABLE ONLY public.workspace_invitations
    ADD CONSTRAINT workspace_invitations_token_hash_key1 UNIQUE (token_hash);

ALTER TABLE ONLY public.old_vault_members
    ADD CONSTRAINT workspace_members_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_pkey1 PRIMARY KEY (id);

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_workspace_user_new_unique UNIQUE (workspace_id, user_id);

ALTER TABLE ONLY public.old_vault_members
    ADD CONSTRAINT workspace_members_workspace_user_unique UNIQUE (workspace_id, user_id);

ALTER TABLE ONLY public.vaults
    ADD CONSTRAINT workspaces_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_pkey1 PRIMARY KEY (id);

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_slug_key1 UNIQUE (slug);

CREATE INDEX "account_userId_idx" ON public.account USING btree (user_id);

CREATE INDEX api_keys_user_id_idx ON public.api_keys USING btree (user_id);

CREATE INDEX api_keys_user_workspace_idx ON public.api_keys USING btree (user_id, workspace_id);

CREATE INDEX api_keys_workspace_id_idx ON public.api_keys USING btree (workspace_id);

CREATE UNIQUE INDEX ingest_sessions_owner_key_uidx ON public.ingest_sessions USING btree (workspace_id, user_id, scope, session_key);

CREATE INDEX ingest_sessions_owner_last_seen_idx ON public.ingest_sessions USING btree (workspace_id, user_id, last_seen_at);

CREATE INDEX legacy_oauth_access_token_client_id_idx ON public.legacy_oauth_access_token USING btree (client_id);

CREATE INDEX legacy_oauth_access_token_user_id_idx ON public.legacy_oauth_access_token USING btree (user_id);

CREATE INDEX legacy_oauth_application_user_id_idx ON public.legacy_oauth_application USING btree (user_id);

CREATE INDEX legacy_oauth_consent_client_id_idx ON public.legacy_oauth_consent USING btree (client_id);

CREATE INDEX legacy_oauth_consent_user_id_idx ON public.legacy_oauth_consent USING btree (user_id);

CREATE INDEX mcp_workspace_selections_workspace_idx ON public.mcp_workspace_selections USING btree (workspace_id);

CREATE INDEX memories_content_tsv_idx ON public.memories USING gin (content_tsv);

CREATE INDEX memories_embedding_idx ON public.memories USING hnsw (embedding public.vector_cosine_ops);

CREATE INDEX memories_handoff_current_idx ON public.memories USING btree (workspace_id, user_id, project) WHERE ((kind = 'handoff'::text) AND (is_current = true) AND (deleted_at IS NULL));

CREATE INDEX memories_ingest_session_idx ON public.memories USING btree (ingest_session_id);

CREATE INDEX memories_root_idx ON public.memories USING btree (root_id);

CREATE INDEX memories_supersedes_idx ON public.memories USING btree (supersedes_id);

CREATE INDEX memories_user_current_idx ON public.memories USING btree (user_id, is_current, deleted_at);

CREATE INDEX memories_user_scope_current_idx ON public.memories USING btree (user_id, scope, is_current, deleted_at);

CREATE INDEX memories_user_scope_project_current_idx ON public.memories USING btree (user_id, scope, project) WHERE ((is_current = true) AND (deleted_at IS NULL));

CREATE INDEX memories_valid_until_idx ON public.memories USING btree (valid_until);

CREATE INDEX memories_vault_scope_type_current_idx ON public.memories USING btree (vault_id, scope, memory_type) WHERE ((is_current = true) AND (deleted_at IS NULL));

CREATE INDEX memories_workspace_member_current_idx ON public.memories USING btree (workspace_id, user_id, memory_type) WHERE ((is_current = true) AND (deleted_at IS NULL));

CREATE INDEX memories_workspace_scope_type_current_idx ON public.memories USING btree (vault_id, scope, memory_type) WHERE ((is_current = true) AND (deleted_at IS NULL));

CREATE INDEX memory_evidence_chunk_idx ON public.memory_evidence USING btree (chunk_id);

CREATE INDEX memory_evidence_memory_idx ON public.memory_evidence USING btree (memory_id);

CREATE INDEX memory_evidence_source_idx ON public.memory_evidence USING btree (source_id);

CREATE INDEX memory_evidence_vault_scope_idx ON public.memory_evidence USING btree (vault_id, scope);

CREATE INDEX memory_evidence_workspace_scope_idx ON public.memory_evidence USING btree (vault_id, scope);

CREATE INDEX memory_feedback_memory_idx ON public.memory_feedback USING btree (memory_id);

CREATE INDEX memory_feedback_user_idx ON public.memory_feedback USING btree (user_id);

CREATE INDEX memory_rebuild_log_run_idx ON public.memory_rebuild_log USING btree (run_id);

CREATE INDEX memory_relations_source_idx ON public.memory_relations USING btree (source_id);

CREATE INDEX memory_relations_target_idx ON public.memory_relations USING btree (target_id);

CREATE INDEX memory_relations_vault_scope_idx ON public.memory_relations USING btree (vault_id, scope);

CREATE INDEX memory_relations_workspace_scope_idx ON public.memory_relations USING btree (vault_id, scope);

CREATE INDEX memory_source_chunks_content_tsv_idx ON public.memory_source_chunks USING gin (memory_source_chunks_content_tsv);

CREATE INDEX memory_source_chunks_embedding_idx ON public.memory_source_chunks USING hnsw (embedding public.vector_cosine_ops);

CREATE INDEX memory_source_chunks_source_idx ON public.memory_source_chunks USING btree (source_id);

CREATE INDEX memory_source_chunks_user_scope_idx ON public.memory_source_chunks USING btree (user_id, scope, project);

CREATE INDEX memory_source_chunks_vault_scope_idx ON public.memory_source_chunks USING btree (vault_id, scope, project);

CREATE INDEX memory_source_chunks_workspace_scope_idx ON public.memory_source_chunks USING btree (vault_id, scope, project);

CREATE INDEX memory_sources_content_hash_idx ON public.memory_sources USING btree (vault_id, content_hash);

CREATE INDEX memory_sources_ingest_session_idx ON public.memory_sources USING btree (ingest_session_id);

CREATE INDEX memory_sources_status_created_idx ON public.memory_sources USING btree (status, created_at);

CREATE UNIQUE INDEX memory_sources_transcript_hash_uidx ON public.memory_sources USING btree (workspace_id, user_id, content_hash) WHERE ((vault_id IS NULL) AND (content_hash IS NOT NULL) AND (status <> 'failed'::text));

CREATE INDEX memory_sources_user_status_idx ON public.memory_sources USING btree (user_id, status);

CREATE INDEX memory_sources_vault_status_idx ON public.memory_sources USING btree (vault_id, status);

CREATE INDEX memory_sources_workspace_phase_idx ON public.memory_sources USING btree (vault_id, processing_phase);

CREATE INDEX memory_sources_workspace_status_idx ON public.memory_sources USING btree (vault_id, status);

CREATE INDEX memory_sources_workspace_vault_idx ON public.memory_sources USING btree (workspace_id, vault_id);

CREATE INDEX "oauthAccessToken_authorizationCodeId_idx" ON public.oauth_access_token USING btree (authorization_code_id);

CREATE INDEX "oauthAccessToken_clientId_idx" ON public.oauth_access_token USING btree (client_id);

CREATE INDEX "oauthAccessToken_refreshId_idx" ON public.oauth_access_token USING btree (refresh_id);

CREATE INDEX "oauthAccessToken_sessionId_idx" ON public.oauth_access_token USING btree (session_id);

CREATE INDEX "oauthAccessToken_userId_idx" ON public.oauth_access_token USING btree (user_id);

CREATE INDEX "oauthClientResource_clientId_idx" ON public.oauth_client_resource USING btree (client_id);

CREATE UNIQUE INDEX "oauthClientResource_clientId_resourceId_uidx" ON public.oauth_client_resource USING btree (client_id, resource_id);

CREATE INDEX "oauthClientResource_resourceId_idx" ON public.oauth_client_resource USING btree (resource_id);

CREATE INDEX "oauthClient_userId_idx" ON public.oauth_client USING btree (user_id);

CREATE INDEX "oauthConsent_clientId_idx" ON public.oauth_consent USING btree (client_id);

CREATE INDEX "oauthConsent_userId_idx" ON public.oauth_consent USING btree (user_id);

CREATE INDEX "oauthRefreshToken_authorizationCodeId_idx" ON public.oauth_refresh_token USING btree (authorization_code_id);

CREATE INDEX "oauthRefreshToken_clientId_idx" ON public.oauth_refresh_token USING btree (client_id);

CREATE INDEX "oauthRefreshToken_sessionId_idx" ON public.oauth_refresh_token USING btree (session_id);

CREATE INDEX "oauthRefreshToken_userId_idx" ON public.oauth_refresh_token USING btree (user_id);

CREATE UNIQUE INDEX project_cards_owner_project_uidx ON public.project_cards USING btree (workspace_id, user_id, scope, project);

CREATE INDEX "session_userId_idx" ON public.session USING btree (user_id);

CREATE INDEX subscriptions_dodo_subscription_idx ON public.subscriptions USING btree (dodo_subscription_id);

CREATE UNIQUE INDEX subscriptions_workspace_unique ON public.subscriptions USING btree (workspace_id);

CREATE UNIQUE INDEX vaults_workspace_default_unique ON public.vaults USING btree (workspace_id) WHERE (is_default = true);

CREATE INDEX vaults_workspace_idx ON public.vaults USING btree (workspace_id);

CREATE UNIQUE INDEX vaults_workspace_slug_unique ON public.vaults USING btree (workspace_id, slug);

CREATE INDEX verification_identifier_idx ON public.verification USING btree (identifier);

CREATE INDEX workspace_invitations_email_idx ON public.old_vault_invitations USING btree (email);

CREATE INDEX workspace_invitations_token_hash_idx ON public.old_vault_invitations USING btree (token_hash);

CREATE INDEX workspace_invitations_workspace_idx ON public.old_vault_invitations USING btree (workspace_id);

CREATE INDEX workspace_members_user_idx ON public.old_vault_members USING btree (user_id);

CREATE INDEX workspace_members_workspace_idx ON public.old_vault_members USING btree (workspace_id);

CREATE INDEX workspace_members_workspace_role_idx ON public.workspace_members USING btree (workspace_id, role);

CREATE INDEX workspaces_created_by_idx ON public.vaults USING btree (created_by_user_id);

ALTER TABLE ONLY public.account
    ADD CONSTRAINT account_user_id_user_id_fk FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.api_keys
    ADD CONSTRAINT api_keys_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ingest_sessions
    ADD CONSTRAINT ingest_sessions_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.mcp_workspace_selections
    ADD CONSTRAINT mcp_workspace_selections_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.memories
    ADD CONSTRAINT memories_ingest_session_id_fkey FOREIGN KEY (ingest_session_id) REFERENCES public.ingest_sessions(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.memories
    ADD CONSTRAINT memories_vault_id_vaults_id_fk FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.memories
    ADD CONSTRAINT memories_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.memory_evidence
    ADD CONSTRAINT memory_evidence_chunk_id_fkey FOREIGN KEY (chunk_id) REFERENCES public.memory_source_chunks(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.memory_evidence
    ADD CONSTRAINT memory_evidence_memory_id_fkey FOREIGN KEY (memory_id) REFERENCES public.memories(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.memory_evidence
    ADD CONSTRAINT memory_evidence_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.memory_sources(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.memory_evidence
    ADD CONSTRAINT memory_evidence_vault_id_vaults_id_fk FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.memory_evidence
    ADD CONSTRAINT memory_evidence_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.memory_feedback
    ADD CONSTRAINT memory_feedback_memory_id_fkey FOREIGN KEY (memory_id) REFERENCES public.memories(id);

ALTER TABLE ONLY public.memory_relations
    ADD CONSTRAINT memory_relations_vault_id_vaults_id_fk FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.memory_relations
    ADD CONSTRAINT memory_relations_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.memory_source_chunks
    ADD CONSTRAINT memory_source_chunks_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.memory_sources(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.memory_source_chunks
    ADD CONSTRAINT memory_source_chunks_vault_id_vaults_id_fk FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.memory_source_chunks
    ADD CONSTRAINT memory_source_chunks_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.memory_sources
    ADD CONSTRAINT memory_sources_ingest_session_id_fkey FOREIGN KEY (ingest_session_id) REFERENCES public.ingest_sessions(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.memory_sources
    ADD CONSTRAINT memory_sources_vault_id_vaults_id_fk FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.memory_sources
    ADD CONSTRAINT memory_sources_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.legacy_oauth_access_token
    ADD CONSTRAINT oauth_access_token_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.legacy_oauth_application(client_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.oauth_access_token
    ADD CONSTRAINT oauth_access_token_client_id_oauth_client_client_id_fk FOREIGN KEY (client_id) REFERENCES public.oauth_client(client_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.oauth_access_token
    ADD CONSTRAINT oauth_access_token_refresh_id_oauth_refresh_token_id_fk FOREIGN KEY (refresh_id) REFERENCES public.oauth_refresh_token(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.oauth_access_token
    ADD CONSTRAINT oauth_access_token_session_id_session_id_fk FOREIGN KEY (session_id) REFERENCES public.session(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.legacy_oauth_access_token
    ADD CONSTRAINT oauth_access_token_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.oauth_access_token
    ADD CONSTRAINT oauth_access_token_user_id_user_id_fk FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.legacy_oauth_application
    ADD CONSTRAINT oauth_application_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.oauth_client_resource
    ADD CONSTRAINT oauth_client_resource_client_id_oauth_client_client_id_fk FOREIGN KEY (client_id) REFERENCES public.oauth_client(client_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.oauth_client_resource
    ADD CONSTRAINT oauth_client_resource_resource_id_oauth_resource_identifier_fk FOREIGN KEY (resource_id) REFERENCES public.oauth_resource(identifier) ON DELETE CASCADE;

ALTER TABLE ONLY public.oauth_client
    ADD CONSTRAINT oauth_client_user_id_user_id_fk FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.legacy_oauth_consent
    ADD CONSTRAINT oauth_consent_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.legacy_oauth_application(client_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.oauth_consent
    ADD CONSTRAINT oauth_consent_client_id_oauth_client_client_id_fk FOREIGN KEY (client_id) REFERENCES public.oauth_client(client_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.legacy_oauth_consent
    ADD CONSTRAINT oauth_consent_user_id_fkey FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.oauth_consent
    ADD CONSTRAINT oauth_consent_user_id_user_id_fk FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.oauth_refresh_token
    ADD CONSTRAINT oauth_refresh_token_client_id_oauth_client_client_id_fk FOREIGN KEY (client_id) REFERENCES public.oauth_client(client_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.oauth_refresh_token
    ADD CONSTRAINT oauth_refresh_token_session_id_session_id_fk FOREIGN KEY (session_id) REFERENCES public.session(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.oauth_refresh_token
    ADD CONSTRAINT oauth_refresh_token_user_id_user_id_fk FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.project_cards
    ADD CONSTRAINT project_cards_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.session
    ADD CONSTRAINT session_user_id_user_id_fk FOREIGN KEY (user_id) REFERENCES public."user"(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vaults
    ADD CONSTRAINT vaults_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.old_vault_invitations
    ADD CONSTRAINT workspace_invitations_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.vaults(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.workspace_invitations
    ADD CONSTRAINT workspace_invitations_workspace_id_fkey1 FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.old_vault_members
    ADD CONSTRAINT workspace_members_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.vaults(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_workspace_id_fkey1 FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;

INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES
  ('53ac2768195e6510969fee39ca7455a06cf96016d8f5bf422c5c9b99c334e7e2', 1775909545068),
  ('ec33b6c13559936292b0ce378af6f2f2309d9d0356eee1776ac655602d3a2350', 1776864000000),
  ('8b0e5bc9e4eb2c0ce611a90f3d269d6d2f461e50c22a02b8938c1379d0865400', 1776902400000),
  ('adb17f42a3259ed462a134a3357d477faa370c5e27fa1bf2fe2f069846254103', 1778102400000),
  ('bbdcf1c1932405939d354da263ae261dd4d4cff3b352bd0d2b6fc700ec9df9b2', 1778457600000),
  ('7b571a55147d845464800ec10a9c668aeb0c798e4f5c3369d8631446c8766b34', 1780185600000),
  ('590b03447b055303c89aa5d3c45241e8fb81014f81e63e265985f17e124d9d40', 1780272000000),
  ('ca1cdef92b116a8d562744f580e050d785711eda4f41150340fedb3d9f5b8237', 1780358400000),
  ('3622df04813e777834b83d05d4d90984ddb237229a5cdb20b1c68c23731b7b64', 1782518400000),
  ('66616fb87eed7d7a5c3fddd09a4d1d7de63a2118e3e3c9b8e66220440338787c', 1782777600000),
  ('804b9f0eeeb83b0db675d424f0cc84b65e270cfd4ce9409ef35613d1064ea784', 1794873600000),
  ('37c20fdc74c9826bb3a2ac9f496d1e16acb6bee9eda96ac356c035d8bb392581', 1796342400000),
  ('004d2feab00188d6823a26a10dd4cf3d50c49ef59713983eee20542c84c00387', 1796515200000);
