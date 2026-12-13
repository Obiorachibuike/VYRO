import type { Config } from '../config.js';
import { AppError } from '../errors.js';
import type { Cache } from '../db/redis.js';
import { createDexScreenerProvider } from './dexscreener.js';
import { createJupiterProvider } from './jupiter.js';
import type { MarketProvider, TokenMarket, TokenSearchResult, TrendingToken } from './types.js';

export type MarketRegistry = {
  primary: MarketProvider;
  fallback: MarketProvider;
  /** Primary with fallback, cached, and every result stamped with provider + age. */
  tokenMarket(mint: string): Promise<TokenMarket | null>;
  search(query: string, limit: number): Promise<TokenSearchResult[]>;
  trending(kind: 'trending' | 'latest', limit: number): Promise<TrendingToken[]>;
  prices(mints: string[]): Promise<Record<string, { priceUsd: string; observedAt: string; provider: string; liquidityUsd: string | null }>>;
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
