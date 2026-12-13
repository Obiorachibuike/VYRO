/**
 * Market-data contracts.
 *
 * Every provider returns its own `observedAt` and `freshness` so callers can
 * distinguish verified, recent facts from estimates or stale cache entries.
 * Optional figures are `null`, never substituted with invented values.
 */
export type Freshness = 'fresh' | 'stale' | 'unknown';

/**
 * Price change and volume across the horizons the trading UI shows.
 *
 * Each field is independently nullable: providers omit horizons they do not
 * compute, and a missing horizon is reported as unknown rather than as zero.
 */
export type Changes = {
  m5Pct: string | null;
  h1Pct: string | null;
  h6Pct: string | null;
  h24Pct: string | null;
};

export type Volumes = {
  m5Usd: string | null;
  h1Usd: string | null;
  h6Usd: string | null;
  h24Usd: string | null;
};

/** Buy/sell transaction counts. Absent when the provider does not report them. */
export type TradeCounts = { buys: number; sells: number };

export type TokenMarket = {
  mint: string;
  name: string | null;
  symbol: string | null;
  imageUrl: string | null;
  priceUsd: string | null;
  priceChange24hPct: string | null;
  volume24hUsd: string | null;
  liquidityUsd: string | null;
  marketCapUsd: string | null;
  /** Fully diluted valuation, reported separately from market cap when known. */
  fdvUsd: string | null;
  holderCount: number | null;
  pairAddress: string | null;
  dexId: string | null;
  pairCreatedAt: string | null;
  pairAgeSeconds: number | null;
  changes: Changes;
  volumes: Volumes;
  txns24h: TradeCounts | null;
  observedAt: string;
  freshness: Freshness;
  provider: string;
};

export type TokenSearchResult = {
  mint: string;
  name: string | null;
  symbol: string | null;
  imageUrl: string | null;
  liquidityUsd: string | null;
  volume24hUsd: string | null;
  priceUsd: string | null;
  priceChange24hPct: string | null;
  marketCapUsd: string | null;
  fdvUsd: string | null;
  ageDays: number | null;
  /** Exact pair age, so 'new pairs' can distinguish minutes from days. */
  pairAgeSeconds: number | null;
  changes: Changes;
  volumes: Volumes;
  txns24h: TradeCounts | null;
  dexId: string | null;
  /** When the provider was queried for this row. */
  observedAt: string;
  provider: string;
};

export type TrendingToken = TokenSearchResult & { rank: number; tier: string };

export type HolderDistribution = {
  /** RPC-derived largest accounts; excludes the mint and known AMM vaults where detectable. */
  topHolders: { address: string; rawAmount: string; sharePct: string }[];
  totalAccounts: number | null;
  observedAt: string;
  provider: string;
  limitations: string[];
};

export interface MarketProvider {
  readonly name: string;
  search(query: string, limit: number): Promise<TokenSearchResult[]>;
  trending(tiers: string[], limit: number): Promise<TrendingToken[]>;
  /** Most recently created tokens with at least minimal liquidity. */
  latest(limit: number): Promise<TokenSearchResult[]>;
  tokenMarket(mint: string): Promise<TokenMarket | null>;
  /** Batch prices used for portfolio valuation. Missing mints are absent, never zero-filled. */
  prices(mints: string[]): Promise<Record<string, { priceUsd: string; observedAt: string; provider: string; liquidityUsd: string | null }>>;
}

export const MAX_SEARCH_LIMIT = 30;

/** Discovery orderings. Each maps to a real provider field, never a guess. */
export const DISCOVERY_SORTS = ['trending', 'new', 'gainers', 'losers', 'volume', 'liquidity', 'marketCap', 'traded'] as const;
export type DiscoverySort = (typeof DISCOVERY_SORTS)[number];
export type DiscoveryRow = TokenSearchResult & { rank: number };
export type DiscoveryPage = {
  sort: DiscoverySort;
  tokens: DiscoveryRow[];
  provider: string;
  observedAt: string;
  /** Rows lacked the field needed for this ordering and were excluded. */
  excludedForMissingMetric: number;
  notes: string[];
};

/**
 * The all-unknown shapes below exist so every provider must state, field by
 * field, that it has no observation. A provider cannot silently inherit a
 * plausible-looking default for a metric it does not publish.
 */
export const UNKNOWN_CHANGES: Changes = { m5Pct: null, h1Pct: null, h6Pct: null, h24Pct: null };
export const UNKNOWN_VOLUMES: Volumes = { m5Usd: null, h1Usd: null, h6Usd: null, h24Usd: null };
