import { sql } from 'drizzle-orm';
import {
  bigint, boolean, check, foreignKey, index, integer, jsonb, numeric, pgEnum, pgTable, primaryKey,
  smallint, text, timestamp, uniqueIndex, uuid, varchar,
} from 'drizzle-orm/pg-core';

/**
 * VYRO persistence schema.
 *
 * Conventions
 * - Financial quantities are never floats: raw token amounts are `numeric(78,0)`
 *   (exact integers up to 2^256), SOL is `bigint` lamports, prices are
 *   `numeric(38,18)` and USD values `numeric(38,8)`.
 * - Wallet addresses are base58 strings. Signature bytes are stored verbatim as
 *   64-byte signatures in base58.
 * - Nothing here stores seed phrases, private keys or signing payloads.
 */

const createdAt = timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow();
const updatedAt = timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow();

export const riskCategory = pgEnum('risk_category', ['unknown', 'low_information', 'elevated', 'high', 'critical']);
export const authChallengeStatus = pgEnum('auth_challenge_status', ['pending', 'consumed', 'expired']);
export const portfolioSource = pgEnum('portfolio_source', ['wallet_lookup', 'user_refresh']);
export const quoteFreshness = pgEnum('quote_freshness', ['fresh', 'stale', 'unknown']);
export const swapIntentStatus = pgEnum('swap_intent_status', [
  'created', 'quoted', 'reviewed', 'prepared', 'wallet_submitting', 'submitted', 'confirmed', 'failed', 'expired', 'rejected',
]);
export const automationKind = pgEnum('automation_kind', ['limit_order', 'sniper', 'copy_trading', 'strategy']);
export const automationStatus = pgEnum('automation_status', ['draft', 'awaiting_approval', 'active', 'paused', 'cancelled', 'expired', 'completed', 'failed']);

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  primaryWallet: varchar('primary_wallet', { length: 64 }).notNull(),
  displayName: varchar('display_name', { length: 80 }),
  createdAt,
  updatedAt,
}, table => ({
  primaryWalletUnique: uniqueIndex('users_primary_wallet_key').on(table.primaryWallet),
}));

export const wallets = pgTable('wallets', {
  id: uuid('id').primaryKey().defaultRandom(),
  address: varchar('address', { length: 64 }).notNull(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  label: varchar('label', { length: 80 }),
  createdAt,
  updatedAt,
}, table => ({
  addressUnique: uniqueIndex('wallets_address_key').on(table.address),
}));

/** Short-lived single-use challenges. A wallet address is not proof of ownership until the signature verifies. */
export const authChallenges = pgTable('auth_challenges', {
  id: uuid('id').primaryKey().defaultRandom(),
  walletAddress: varchar('wallet_address', { length: 64 }).notNull(),
  nonce: varchar('nonce', { length: 128 }).notNull(),
  message: text('message').notNull(),
  status: authChallengeStatus('status').notNull().default('pending'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  createdAt,
}, table => ({
  nonceUnique: uniqueIndex('auth_challenges_nonce_key').on(table.nonce),
  walletIndex: index('auth_challenges_wallet_status_idx').on(table.walletAddress, table.status),
}));

export const authSessions = pgTable('auth_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  walletAddress: varchar('wallet_address', { length: 64 }).notNull(),
  /** SHA-256 of the session token: the raw token only ever exists in the client cookie. */
  tokenHash: varchar('token_hash', { length: 64 }).notNull(),
  challengeId: uuid('challenge_id').references(() => authChallenges.id, { onDelete: 'set null' }),
  userAgent: varchar('user_agent', { length: 255 }),
  createdAt,
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
}, table => ({
  tokenHashUnique: uniqueIndex('auth_sessions_token_hash_key').on(table.tokenHash),
  userIndex: index('auth_sessions_user_idx').on(table.userId),
}));

export const userPreferences = pgTable('user_preferences', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  slippageBps: integer('slippage_bps').notNull().default(50),
  priorityLevel: varchar('priority_level', { length: 16 }).notNull().default('medium'),
  theme: varchar('theme', { length: 16 }).notNull().default('dark'),
  createdAt,
  updatedAt,
}, table => ({
  slippageRange: check('user_preferences_slippage_bps_check', sql`${table.slippageBps} between 1 and 3000`),
}));

// ---------------------------------------------------------------------------
// Tokens, market data, risk
// ---------------------------------------------------------------------------

export const tokens = pgTable('tokens', {
  mint: varchar('mint', { length: 64 }).primaryKey(),
  program: varchar('program', { length: 64 }).notNull(),
  decimals: smallint('decimals').notNull(),
  name: varchar('name', { length: 128 }),
  symbol: varchar('symbol', { length: 32 }),
  logoUri: text('logo_uri'),
  metadataSource: varchar('metadata_source', { length: 32 }),
  metadataVerified: boolean('metadata_verified').notNull().default(false),
  /** Copy-in of the Metaplex mint/freeze authority state, with observation slot. */
  mintAuthorityDisabled: boolean('mint_authority_disabled'),
  freezeAuthorityDisabled: boolean('freeze_authority_disabled'),
  extensions: jsonb('extensions').$type<string[]>(),
  observedSlot: bigint('observed_slot', { mode: 'bigint' }),
  observedAt: timestamp('observed_at', { withTimezone: true }),
  createdAt,
  updatedAt,
}, table => ({
  symbolIndex: index('tokens_symbol_idx').on(table.symbol),
  nameIndex: index('tokens_name_idx').on(table.name),
}));

export const marketSnapshots = pgTable('market_snapshots', {
  id: uuid('id').primaryKey().defaultRandom(),
  mint: varchar('mint', { length: 64 }).notNull().references(() => tokens.mint, { onDelete: 'cascade' }),
  provider: varchar('provider', { length: 32 }).notNull(),
  priceUsd: numeric('price_usd', { precision: 38, scale: 18 }),
  priceChange24h: numeric('price_change_24h', { precision: 18, scale: 8 }),
  volume24hUsd: numeric('volume_24h_usd', { precision: 38, scale: 8 }),
  liquidityUsd: numeric('liquidity_usd', { precision: 38, scale: 8 }),
  marketCapUsd: numeric('market_cap_usd', { precision: 38, scale: 8 }),
  holders: integer('holders'),
  observedAt: timestamp('observed_at', { withTimezone: true }).notNull(),
  recordedAt: createdAt,
  freshness: quoteFreshness('freshness').notNull().default('unknown'),
}, table => ({
  mintObserved: index('market_snapshots_mint_observed_idx').on(table.mint, table.observedAt),
  providerObserved: index('market_snapshots_provider_observed_idx').on(table.provider, table.observedAt),
}));

export const riskAssessments = pgTable('risk_assessments', {
  id: uuid('id').primaryKey().defaultRandom(),
  mint: varchar('mint', { length: 64 }).notNull().references(() => tokens.mint, { onDelete: 'cascade' }),
  score: smallint('score').notNull(),
  category: riskCategory('category').notNull(),
  indicators: jsonb('indicators').$type<{ code: string; severity: string; detail: string }[]>().notNull(),
  limitations: jsonb('limitations').$type<string[]>().notNull(),
  evidenceSlot: bigint('evidence_slot', { mode: 'bigint' }),
  analyzerVersion: varchar('analyzer_version', { length: 16 }).notNull(),
  analyzedAt: timestamp('analyzed_at', { withTimezone: true }).notNull().defaultNow(),
}, table => ({
  mintAnalyzed: index('risk_assessments_mint_analyzed_idx').on(table.mint, table.analyzedAt),
  scoreRange: check('risk_assessments_score_check', sql`${table.score} between 0 and 100`),
}));

// ---------------------------------------------------------------------------
// Portfolio
// ---------------------------------------------------------------------------

export const portfolioSnapshots = pgTable('portfolio_snapshots', {
  id: uuid('id').primaryKey().defaultRandom(),
  walletAddress: varchar('wallet_address', { length: 64 }).notNull(),
  source: portfolioSource('source').notNull().default('user_refresh'),
  slot: bigint('slot', { mode: 'bigint' }),
  solLamports: numeric('sol_lamports', { precision: 20, scale: 0 }),
  valuedUsd: numeric('valued_usd', { precision: 38, scale: 8 }),
  unvaluedMints: integer('unvalued_mints').notNull().default(0),
  tokenCount: integer('token_count').notNull().default(0),
  createdAt,
}, table => ({
  walletCreated: index('portfolio_snapshots_wallet_created_idx').on(table.walletAddress, table.createdAt),
}));

export const portfolioPositions = pgTable('portfolio_positions', {
  id: uuid('id').primaryKey().defaultRandom(),
  snapshotId: uuid('snapshot_id').notNull().references(() => portfolioSnapshots.id, { onDelete: 'cascade' }),
  mint: varchar('mint', { length: 64 }).notNull(),
  program: varchar('program', { length: 64 }).notNull(),
  rawAmount: numeric('raw_amount', { precision: 78, scale: 0 }).notNull(),
  decimals: smallint('decimals').notNull(),
  priceUsd: numeric('price_usd', { precision: 38, scale: 18 }),
  valueUsd: numeric('value_usd', { precision: 38, scale: 8 }),
  valuationStatus: varchar('valuation_status', { length: 24 }).notNull(),
}, table => ({
  snapshotMintUnique: uniqueIndex('portfolio_positions_snapshot_mint_key').on(table.snapshotId, table.mint),
}));

// ---------------------------------------------------------------------------
// Swaps, orders, automation
// ---------------------------------------------------------------------------

export const swapIntents = pgTable('swap_intents', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  walletAddress: varchar('wallet_address', { length: 64 }).notNull(),
  inputMint: varchar('input_mint', { length: 64 }).notNull(),
  outputMint: varchar('output_mint', { length: 64 }).notNull(),
  amountIn: numeric('amount_in', { precision: 78, scale: 0 }).notNull(),
  slippageBps: integer('slippage_bps').notNull(),
  status: swapIntentStatus('status').notNull().default('created'),
  quoteProvider: varchar('quote_provider', { length: 32 }),
  outAmount: numeric('out_amount', { precision: 78, scale: 0 }),
  minimumOutAmount: numeric('minimum_out_amount', { precision: 78, scale: 0 }),
  priceImpactPct: numeric('price_impact_pct', { precision: 18, scale: 8 }),
  quoteObservedAt: timestamp('quote_observed_at', { withTimezone: true }),
  /** Server-side fingerprint of the exact unsigned message, never the signed wire transaction. */
  transactionFingerprint: varchar('transaction_fingerprint', { length: 64 }),
  preparedMessage: text('prepared_message'),
  blockhash: varchar('blockhash', { length: 64 }),
  lastValidBlockHeight: bigint('last_valid_block_height', { mode: 'bigint' }),
  preparedAt: timestamp('prepared_at', { withTimezone: true }),
  submittedSignature: varchar('submitted_signature', { length: 96 }),
  submittedAt: timestamp('submitted_at', { withTimezone: true }),
  confirmationStatus: varchar('confirmation_status', { length: 24 }),
  failureCode: varchar('failure_code', { length: 64 }),
  createdAt,
  updatedAt,
}, table => ({
  walletCreated: index('swap_intents_wallet_created_idx').on(table.walletAddress, table.createdAt),
  statusIndex: index('swap_intents_status_idx').on(table.status),
  signatureUnique: uniqueIndex('swap_intents_signature_key').on(table.submittedSignature),
}));

export const transactions = pgTable('transactions', {
  signature: varchar('signature', { length: 96 }).primaryKey(),
  walletAddress: varchar('wallet_address', { length: 64 }).notNull(),
  slot: bigint('slot', { mode: 'bigint' }),
  cluster: varchar('cluster', { length: 16 }).notNull().default('mainnet-beta'),
  status: varchar('status', { length: 24 }).notNull(),
  errorKind: varchar('error_kind', { length: 80 }),
  intentId: uuid('intent_id').references(() => swapIntents.id, { onDelete: 'set null' }),
  firstSeenAt: createdAt,
  lastReconciledAt: timestamp('last_reconciled_at', { withTimezone: true }),
}, table => ({
  walletTime: index('transactions_wallet_time_idx').on(table.walletAddress, table.firstSeenAt),
}));

export const limitOrders = pgTable('limit_orders', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  walletAddress: varchar('wallet_address', { length: 64 }).notNull(),
  inputMint: varchar('input_mint', { length: 64 }).notNull(),
  outputMint: varchar('output_mint', { length: 64 }).notNull(),
  amountIn: numeric('amount_in', { precision: 78, scale: 0 }).notNull(),
  limitPrice: numeric('limit_price', { precision: 38, scale: 18 }).notNull(),
  status: automationStatus('status').notNull().default('draft'),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  createdAt,
  updatedAt,
}, table => ({
  userStatus: index('limit_orders_user_status_idx').on(table.userId, table.status),
}));

export const automationConfigs = pgTable('automation_configs', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: automationKind('kind').notNull(),
  name: varchar('name', { length: 80 }).notNull(),
  status: automationStatus('status').notNull().default('draft'),
  config: jsonb('config').$type<Record<string, unknown>>().notNull(),
  maxDailySpendLamports: bigint('max_daily_spend_lamports', { mode: 'bigint' }),
  emergencyDisabledAt: timestamp('emergency_disabled_at', { withTimezone: true }),
  createdAt,
  updatedAt,
}, table => ({
  userKind: index('automation_configs_user_kind_idx').on(table.userId, table.kind),
}));

export const automationEvents = pgTable('automation_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  configId: uuid('config_id').notNull().references(() => automationConfigs.id, { onDelete: 'cascade' }),
  type: varchar('type', { length: 40 }).notNull(),
  detail: jsonb('detail').$type<Record<string, unknown>>().notNull(),
  createdAt,
}, table => ({
  configTime: index('automation_events_config_time_idx').on(table.configId, table.createdAt),
}));

// ---------------------------------------------------------------------------
// Watchlists, notifications, audit, rate limiting
// ---------------------------------------------------------------------------

export const watchlists = pgTable('watchlists', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 60 }).notNull().default('Default'),
  createdAt,
}, table => ({
  userUnique: uniqueIndex('watchlists_user_name_key').on(table.userId, table.name),
}));

export const watchlistItems = pgTable('watchlist_items', {
  watchlistId: uuid('watchlist_id').notNull().references(() => watchlists.id, { onDelete: 'cascade' }),
  mint: varchar('mint', { length: 64 }).notNull(),
  createdAt,
}, table => ({
  pk: primaryKey({ columns: [table.watchlistId, table.mint] }),
  mintIndex: index('watchlist_items_mint_idx').on(table.mint),
}));

export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: varchar('kind', { length: 40 }).notNull(),
  title: varchar('title', { length: 120 }).notNull(),
  body: text('body').notNull(),
  reference: varchar('reference', { length: 120 }),
  readAt: timestamp('read_at', { withTimezone: true }),
  createdAt,
}, table => ({
  userCreated: index('notifications_user_created_idx').on(table.userId, table.createdAt),
}));

export const auditEvents = pgTable('audit_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  actorType: varchar('actor_type', { length: 16 }).notNull(),
  actorId: varchar('actor_id', { length: 64 }),
  action: varchar('action', { length: 64 }).notNull(),
  target: varchar('target', { length: 120 }),
  outcome: varchar('outcome', { length: 16 }).notNull(),
  metadata: jsonb('metadata').$type<Record<string, unknown>>(),
  createdAt,
}, table => ({
  actionTime: index('audit_events_action_time_idx').on(table.action, table.createdAt),
  actorTime: index('audit_events_actor_time_idx').on(table.actorId, table.createdAt),
}));

export const apiUsage = pgTable('api_usage', {
  id: uuid('id').primaryKey().defaultRandom(),
  route: varchar('route', { length: 80 }).notNull(),
  bucket: timestamp('bucket', { withTimezone: true }).notNull(),
  count: integer('count').notNull().default(0),
}, table => ({
  routeBucket: uniqueIndex('api_usage_route_bucket_key').on(table.route, table.bucket),
}));

export const rateLimitCounters = pgTable('rate_limit_counters', {
  key: varchar('key', { length: 160 }).notNull(),
  windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
  count: integer('count').notNull().default(0),
}, table => ({
  pk: primaryKey({ columns: [table.key, table.windowStart] }),
}));

// ---------------------------------------------------------------------------
// Referential-integrity helpers (explicit FKs for address columns)
// ---------------------------------------------------------------------------

export const walletConnections = pgTable('wallet_connections', {
  id: uuid('id').primaryKey().defaultRandom(),
  walletId: uuid('wallet_id').notNull(),
  sessionId: uuid('session_id').notNull(),
  connectedAt: createdAt,
  disconnectedAt: timestamp('disconnected_at', { withTimezone: true }),
}, table => ({
  walletFk: foreignKey({ columns: [table.walletId], foreignColumns: [wallets.id], name: 'wallet_connections_wallet_fk' }).onDelete('cascade'),
  sessionFk: foreignKey({ columns: [table.sessionId], foreignColumns: [authSessions.id], name: 'wallet_connections_session_fk' }).onDelete('cascade'),
}));
