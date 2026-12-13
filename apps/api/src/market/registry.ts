import type { Config } from '../config.js';
import { AppError } from '../errors.js';
import type { Cache } from '../db/redis.js';
import { createDexScreenerProvider } from './dexscreener.js';
import { createJupiterProvider } from './jupiter.js';
import { buildDiscoveryPage } from './discovery.js';
import type { DiscoveryPage, DiscoverySort, MarketProvider, TokenMarket, TokenSearchResult, TrendingToken } from './types.js';

export type MarketRegistry = {
  primary: MarketProvider;
  fallback: MarketProvider;
  /** Primary with fallback, cached, and every result stamped with provider + age. */
  tokenMarket(mint: string): Promise<TokenMarket | null>;
  search(query: string, limit: number): Promise<TokenSearchResult[]>;
  trending(kind: 'trending' | 'latest', limit: number): Promise<TrendingToken[]>;
  prices(mints: string[]): Promise<Record<string, { priceUsd: string; observedAt: string; provider: string; liquidityUsd: string | null }>>;
  /**
   * One ranked list for the discovery surface.
   *
   * Builds a candidate pool from the provider's boost feed plus its newest
   * pairs, resolves each candidate to real pair data, then orders by the
   * requested metric. Nothing here invents a token that the provider did not
   * return.
   */
  discovery(sort: DiscoverySort, limit: number): Promise<DiscoveryPage>;
};

export function createMarketRegistry(config: Config, cache: Cache, deps: { fetchImpl?: typeof fetch; now?: () => number } = {}): MarketRegistry {
  const shared = { timeoutMs: config.MARKET_DATA_TIMEOUT_MS, fetchImpl: deps.fetchImpl, now: deps.now };
  const primary = createDexScreenerProvider({ baseUrl: config.DEXSCREENER_API_URL, ...shared });
  const fallback = createJupiterProvider({
    baseUrl: config.JUPITER_API_URL.replace(/\/swap\/v1\/?$/, ''),
    apiKey: config.JUPITER_API_KEY,
    ...shared,
  });
  const ttl = config.MARKET_CACHE_TTL_SECONDS;

  async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = await cache.get<T>(key);
    if (hit !== null) return hit;
    const value = await load();
    await cache.set(key, value, ttl);
    return value;
  }

  /**
   * Candidate pool for discovery. The newest feed is always included because it
   * is the only source of pair ages; trending candidates add the tokens the
   * provider is actively surfacing.
   */
  async function loadPool(poolSize: number): Promise<{ tokens: TokenSearchResult[]; provider: string }> {
    const [latestRows, trendingRows] = await Promise.all([
      primary.latest(poolSize).catch((): TokenSearchResult[] => []),
      primary.trending(['trending'], poolSize).catch((): TokenSearchResult[] => []),
    ]);
    const byMint = new Map<string, TokenSearchResult>();
    // Newest first so a token's freshest observation wins when both feeds carry it.
    for (const row of [...latestRows, ...trendingRows]) {
      const existing = byMint.get(row.mint);
      if (!existing) { byMint.set(row.mint, row); continue; }
      // Prefer the row that has more known metrics (a boost row may lack a price).
      const score = (candidate: TokenSearchResult) =>
        [candidate.priceUsd, candidate.liquidityUsd, candidate.volume24hUsd, candidate.changes.h24Pct, candidate.txns24h].filter(v => v !== null).length;
      if (score(row) > score(existing)) byMint.set(row.mint, row);
    }
    let tokens = [...byMint.values()];

    // Fallback: if the primary produced nothing at all (provider outage), the
    // route should still report an honest empty result rather than failing.
    if (tokens.length === 0) {
      const fromFallback = await fallback.trending(['trending'], poolSize).catch((): TokenSearchResult[] => []);
      tokens = fromFallback;
    }
    return { tokens, provider: tokens.length > 0 && tokens[0].provider === 'jupiter' ? 'jupiter' : 'dexscreener' };
  }

  return {
    primary,
    fallback,
    async tokenMarket(mint) {
      return cached(`market:${mint}`, async () => {
        const fromPrimary = await primary.tokenMarket(mint).catch(() => null);
        if (fromPrimary) return fromPrimary;
        return fallback.tokenMarket(mint).catch(() => null);
      });
    },
    async search(query, limit) {
      const trimmed = query.trim();
      if (trimmed.length < 2) return [];
      return cached(`search:${trimmed.toLowerCase()}:${limit}`, async () => {
        let results: TokenSearchResult[] = [];
        try { results = await primary.search(trimmed, limit); } catch (error) {
          if (!(error instanceof AppError)) throw error;
        }
        if (results.length >= Math.min(limit, 3)) return results;
        const supplemental = await fallback.search(trimmed, limit).catch(() => []);
        const seen = new Set(results.map(item => item.mint));
        for (const item of supplemental) {
          if (results.length >= limit) break;
          if (seen.has(item.mint)) continue;
          seen.add(item.mint);
          results.push(item);
        }
        return results;
      });
    },
    async trending(kind, limit) {
      const tiers = kind === 'latest' ? ['latest'] : ['trending'];
      return cached(`trend:${kind}:${limit}`, async () => {
        const rows = kind === 'latest'
          ? await primary.latest(limit).catch(() => [] as TokenSearchResult[])
          : await primary.trending(tiers, limit);
        if (rows.length > 0) {
          return rows.map((row, index): TrendingToken => ({ ...row, rank: 'rank' in row ? (row as TrendingToken).rank : index + 1, tier: 'rank' in row ? (row as TrendingToken).tier : 'market' }));
        }
        return fallback.trending(tiers, limit).catch(() => [] as TrendingToken[]);
      });
    },
    async discovery(sort, limit) {
      // Sorting by age uses the newest feed; every other ordering needs a broad
      // pool so the extremes (biggest gainer, deepest liquidity) are present.
      const poolSize = Math.min(Math.max(limit * 3, 30), 60);
      return cached(`discovery:${sort}:${limit}`, async () => {
        const pool = await loadPool(poolSize);
        return buildDiscoveryPage({
          sort,
          tokens: pool.tokens,
          provider: pool.provider,
          limit,
          observedAt: new Date().toISOString(),
        });
      });
    },
    async prices(mints) {
      const unique = [...new Set(mints.filter(Boolean))];
      if (unique.length === 0) return {};
      return cached(`prices:${[...unique].sort().join(',')}`, async () => {
        const fromJupiter = await fallback.prices(unique).catch((): Record<string, { priceUsd: string; observedAt: string; provider: string; liquidityUsd: string | null }> => ({}));
        const missing = unique.filter(mint => !fromJupiter[mint]);
        if (missing.length === 0) return fromJupiter;
        const fromDex = await primary.prices(missing).catch((): Record<string, { priceUsd: string; observedAt: string; provider: string; liquidityUsd: string | null }> => ({}));
        return { ...fromDex, ...fromJupiter };
      });
    },
  };
}
