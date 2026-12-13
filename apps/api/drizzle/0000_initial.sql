CREATE TYPE "public"."auth_challenge_status" AS ENUM('pending', 'consumed', 'expired');--> statement-breakpoint
CREATE TYPE "public"."automation_kind" AS ENUM('limit_order', 'sniper', 'copy_trading', 'strategy');--> statement-breakpoint
CREATE TYPE "public"."automation_status" AS ENUM('draft', 'awaiting_approval', 'active', 'paused', 'cancelled', 'expired', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."portfolio_source" AS ENUM('wallet_lookup', 'user_refresh');--> statement-breakpoint
CREATE TYPE "public"."quote_freshness" AS ENUM('fresh', 'stale', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."risk_category" AS ENUM('unknown', 'low_information', 'elevated', 'high', 'critical');--> statement-breakpoint
CREATE TYPE "public"."swap_intent_status" AS ENUM('created', 'quoted', 'reviewed', 'prepared', 'wallet_submitting', 'submitted', 'confirmed', 'failed', 'expired', 'rejected');--> statement-breakpoint
CREATE TABLE "api_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"route" varchar(80) NOT NULL,
	"bucket" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_type" varchar(16) NOT NULL,
	"actor_id" varchar(64),
	"action" varchar(64) NOT NULL,
	"target" varchar(120),
	"outcome" varchar(16) NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wallet_address" varchar(64) NOT NULL,
	"nonce" varchar(128) NOT NULL,
	"message" text NOT NULL,
	"status" "auth_challenge_status" DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"wallet_address" varchar(64) NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"challenge_id" uuid,
	"user_agent" varchar(255),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "automation_configs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "automation_kind" NOT NULL,
	"name" varchar(80) NOT NULL,
	"status" "automation_status" DEFAULT 'draft' NOT NULL,
	"config" jsonb NOT NULL,
	"max_daily_spend_lamports" bigint,
	"emergency_disabled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "automation_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"config_id" uuid NOT NULL,
	"type" varchar(40) NOT NULL,
	"detail" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "limit_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"wallet_address" varchar(64) NOT NULL,
	"input_mint" varchar(64) NOT NULL,
	"output_mint" varchar(64) NOT NULL,
	"amount_in" numeric(78, 0) NOT NULL,
	"limit_price" numeric(38, 18) NOT NULL,
	"status" "automation_status" DEFAULT 'draft' NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "market_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mint" varchar(64) NOT NULL,
	"provider" varchar(32) NOT NULL,
	"price_usd" numeric(38, 18),
	"price_change_24h" numeric(18, 8),
	"volume_24h_usd" numeric(38, 8),
	"liquidity_usd" numeric(38, 8),
	"market_cap_usd" numeric(38, 8),
	"holders" integer,
	"observed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"freshness" "quote_freshness" DEFAULT 'unknown' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" varchar(40) NOT NULL,
	"title" varchar(120) NOT NULL,
	"body" text NOT NULL,
	"reference" varchar(120),
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "portfolio_positions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"mint" varchar(64) NOT NULL,
	"program" varchar(64) NOT NULL,
	"raw_amount" numeric(78, 0) NOT NULL,
	"decimals" smallint NOT NULL,
	"price_usd" numeric(38, 18),
	"value_usd" numeric(38, 8),
	"valuation_status" varchar(24) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "portfolio_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wallet_address" varchar(64) NOT NULL,
	"source" "portfolio_source" DEFAULT 'user_refresh' NOT NULL,
	"slot" bigint,
	"sol_lamports" numeric(20, 0),
	"valued_usd" numeric(38, 8),
	"unvalued_mints" integer DEFAULT 0 NOT NULL,
	"token_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rate_limit_counters" (
	"key" varchar(160) NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "rate_limit_counters_key_window_start_pk" PRIMARY KEY("key","window_start")
);
--> statement-breakpoint
CREATE TABLE "risk_assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mint" varchar(64) NOT NULL,
	"score" smallint NOT NULL,
	"category" "risk_category" NOT NULL,
	"indicators" jsonb NOT NULL,
	"limitations" jsonb NOT NULL,
	"evidence_slot" bigint,
	"analyzer_version" varchar(16) NOT NULL,
	"analyzed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "risk_assessments_score_check" CHECK ("risk_assessments"."score" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "swap_intents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"wallet_address" varchar(64) NOT NULL,
	"input_mint" varchar(64) NOT NULL,
	"output_mint" varchar(64) NOT NULL,
	"amount_in" numeric(78, 0) NOT NULL,
	"slippage_bps" integer NOT NULL,
	"status" "swap_intent_status" DEFAULT 'created' NOT NULL,
	"quote_provider" varchar(32),
	"out_amount" numeric(78, 0),
	"minimum_out_amount" numeric(78, 0),
	"price_impact_pct" numeric(18, 8),
	"quote_observed_at" timestamp with time zone,
	"transaction_fingerprint" varchar(64),
	"prepared_message" text,
	"blockhash" varchar(64),
	"last_valid_block_height" bigint,
	"prepared_at" timestamp with time zone,
	"submitted_signature" varchar(96),
	"submitted_at" timestamp with time zone,
	"confirmation_status" varchar(24),
	"failure_code" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tokens" (
	"mint" varchar(64) PRIMARY KEY NOT NULL,
	"program" varchar(64) NOT NULL,
	"decimals" smallint NOT NULL,
	"name" varchar(128),
	"symbol" varchar(32),
	"logo_uri" text,
	"metadata_source" varchar(32),
	"metadata_verified" boolean DEFAULT false NOT NULL,
	"mint_authority_disabled" boolean,
	"freeze_authority_disabled" boolean,
	"extensions" jsonb,
	"observed_slot" bigint,
	"observed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"signature" varchar(96) PRIMARY KEY NOT NULL,
	"wallet_address" varchar(64) NOT NULL,
	"slot" bigint,
	"cluster" varchar(16) DEFAULT 'mainnet-beta' NOT NULL,
	"status" varchar(24) NOT NULL,
	"error_kind" varchar(80),
	"intent_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_reconciled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "user_preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"slippage_bps" integer DEFAULT 50 NOT NULL,
	"priority_level" varchar(16) DEFAULT 'medium' NOT NULL,
	"theme" varchar(16) DEFAULT 'dark' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_preferences_slippage_bps_check" CHECK ("user_preferences"."slippage_bps" between 1 and 3000)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"primary_wallet" varchar(64) NOT NULL,
	"display_name" varchar(80),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wallet_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wallet_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"disconnected_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "wallets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"address" varchar(64) NOT NULL,
	"user_id" uuid,
	"label" varchar(80),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "watchlist_items" (
	"watchlist_id" uuid NOT NULL,
	"mint" varchar(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "watchlist_items_watchlist_id_mint_pk" PRIMARY KEY("watchlist_id","mint")
);
--> statement-breakpoint
CREATE TABLE "watchlists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" varchar(60) DEFAULT 'Default' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_challenge_id_auth_challenges_id_fk" FOREIGN KEY ("challenge_id") REFERENCES "public"."auth_challenges"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_configs" ADD CONSTRAINT "automation_configs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_events" ADD CONSTRAINT "automation_events_config_id_automation_configs_id_fk" FOREIGN KEY ("config_id") REFERENCES "public"."automation_configs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "limit_orders" ADD CONSTRAINT "limit_orders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_snapshots" ADD CONSTRAINT "market_snapshots_mint_tokens_mint_fk" FOREIGN KEY ("mint") REFERENCES "public"."tokens"("mint") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portfolio_positions" ADD CONSTRAINT "portfolio_positions_snapshot_id_portfolio_snapshots_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."portfolio_snapshots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_mint_tokens_mint_fk" FOREIGN KEY ("mint") REFERENCES "public"."tokens"("mint") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "swap_intents" ADD CONSTRAINT "swap_intents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_intent_id_swap_intents_id_fk" FOREIGN KEY ("intent_id") REFERENCES "public"."swap_intents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_preferences" ADD CONSTRAINT "user_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_connections" ADD CONSTRAINT "wallet_connections_wallet_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_connections" ADD CONSTRAINT "wallet_connections_session_fk" FOREIGN KEY ("session_id") REFERENCES "public"."auth_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watchlist_items" ADD CONSTRAINT "watchlist_items_watchlist_id_watchlists_id_fk" FOREIGN KEY ("watchlist_id") REFERENCES "public"."watchlists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watchlists" ADD CONSTRAINT "watchlists_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "api_usage_route_bucket_key" ON "api_usage" USING btree ("route","bucket");--> statement-breakpoint
CREATE INDEX "audit_events_action_time_idx" ON "audit_events" USING btree ("action","created_at");--> statement-breakpoint
CREATE INDEX "audit_events_actor_time_idx" ON "audit_events" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "auth_challenges_nonce_key" ON "auth_challenges" USING btree ("nonce");--> statement-breakpoint
CREATE INDEX "auth_challenges_wallet_status_idx" ON "auth_challenges" USING btree ("wallet_address","status");--> statement-breakpoint
CREATE UNIQUE INDEX "auth_sessions_token_hash_key" ON "auth_sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "auth_sessions_user_idx" ON "auth_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "automation_configs_user_kind_idx" ON "automation_configs" USING btree ("user_id","kind");--> statement-breakpoint
CREATE INDEX "automation_events_config_time_idx" ON "automation_events" USING btree ("config_id","created_at");--> statement-breakpoint
CREATE INDEX "limit_orders_user_status_idx" ON "limit_orders" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "market_snapshots_mint_observed_idx" ON "market_snapshots" USING btree ("mint","observed_at");--> statement-breakpoint
CREATE INDEX "market_snapshots_provider_observed_idx" ON "market_snapshots" USING btree ("provider","observed_at");--> statement-breakpoint
CREATE INDEX "notifications_user_created_idx" ON "notifications" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "portfolio_positions_snapshot_mint_key" ON "portfolio_positions" USING btree ("snapshot_id","mint");--> statement-breakpoint
CREATE INDEX "portfolio_snapshots_wallet_created_idx" ON "portfolio_snapshots" USING btree ("wallet_address","created_at");--> statement-breakpoint
CREATE INDEX "risk_assessments_mint_analyzed_idx" ON "risk_assessments" USING btree ("mint","analyzed_at");--> statement-breakpoint
CREATE INDEX "swap_intents_wallet_created_idx" ON "swap_intents" USING btree ("wallet_address","created_at");--> statement-breakpoint
CREATE INDEX "swap_intents_status_idx" ON "swap_intents" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "swap_intents_signature_key" ON "swap_intents" USING btree ("submitted_signature");--> statement-breakpoint
CREATE INDEX "tokens_symbol_idx" ON "tokens" USING btree ("symbol");--> statement-breakpoint
CREATE INDEX "tokens_name_idx" ON "tokens" USING btree ("name");--> statement-breakpoint
CREATE INDEX "transactions_wallet_time_idx" ON "transactions" USING btree ("wallet_address","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "users_primary_wallet_key" ON "users" USING btree ("primary_wallet");--> statement-breakpoint
CREATE UNIQUE INDEX "wallets_address_key" ON "wallets" USING btree ("address");--> statement-breakpoint
CREATE INDEX "watchlist_items_mint_idx" ON "watchlist_items" USING btree ("mint");--> statement-breakpoint
CREATE UNIQUE INDEX "watchlists_user_name_key" ON "watchlists" USING btree ("user_id","name");