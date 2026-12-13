/**
 * Market-data contracts.
 *
 * Every provider returns its own `observedAt` and `freshness` so callers can
 * distinguish verified, recent facts from estimates or stale cache entries.
 * Optional figures are `null`, never substituted with invented values.
 */
export type Freshness = 'fresh' | 'stale' | 'unknown';

export type TokenMarket = {
  mint: string;
  name: string | null;
  symbol: string | null;
  priceUsd: string | null;
  priceChange24hPct: string | null;
  volume24hUsd: string | null;
  liquidityUsd: string | null;
  marketCapUsd: string | null;
  holderCount: number | null;
  pairAddress: string | null;
  dexId: string | null;
  observedAt: string;
  freshness: Freshness;
  provider: string;
};

export type TokenSearchResult = {
  mint: string;
  name: string | null;
  symbol: string | null;
  liquidityUsd: string | null;
  volume24hUsd: string | null;
  priceUsd: string | null;
  priceChange24hPct: string | null;
  ageDays: number | null;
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
