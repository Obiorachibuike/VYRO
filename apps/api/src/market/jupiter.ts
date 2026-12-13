import { z } from 'zod';
import { AppError } from '../errors.js';
import { UNKNOWN_CHANGES, UNKNOWN_VOLUMES } from './types.js';
import type { MarketProvider, TokenMarket, TokenSearchResult, TrendingToken } from './types.js';

const priceItem = z.object({
  usdPrice: z.number(),
  blockId: z.number().optional(),
  decimals: z.number().optional(),
  priceChange24h: z.number().optional(),
});

const pricesResponse = z.record(z.string(), priceItem);

const tokenInfo = z.object({
  id: z.string(),
  name: z.string().optional(),
  symbol: z.string().optional(),
  decimals: z.number().optional(),
  icon: z.string().optional(),
  tags: z.array(z.string()).optional(),
  daily_volume: z.number().optional(),
  created_at: z.string().optional(),
  liquidity: z.number().optional(),
});

const searchResponse = z.array(tokenInfo);

export type JupiterMarketOptions = {
  /** Jupiter "tokens" base, e.g. https://lite-api.jup.ag */
  baseUrl: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  apiKey?: string;
};

/**
 * Jupiter price and token-catalogue adapter.
 *
 * Prices are used for valuation only. `liquidity` on the tokens endpoint is a
 * provider heuristic, so it is exposed as a provider figure and never labelled
 * as a verified on-chain reserve amount.
 */
export function createJupiterProvider(options: JupiterMarketOptions): MarketProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const headers: Record<string, string> = { accept: 'application/json' };
  if (options.apiKey) headers['x-api-key'] = options.apiKey;

  async function request(path: string): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    try {
      const response = await fetchImpl(`${options.baseUrl}${path}`, { signal: controller.signal, headers });
      if (!response.ok) throw new AppError('MARKET_PROVIDER_FAILED');
      return await response.json();
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('MARKET_PROVIDER_FAILED', { cause: error });
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    name: 'jupiter',
    async prices(mints) {
      const unique = [...new Set(mints)].filter(Boolean);
      const out: Record<string, { priceUsd: string; observedAt: string; provider: string; liquidityUsd: string | null }> = {};
      if (unique.length === 0) return out;
      const observedAt = new Date(now()).toISOString();
      const chunks: string[][] = [];
      for (let index = 0; index < unique.length; index += 50) chunks.push(unique.slice(index, index + 50));
      for (const chunk of chunks) {
        const payload = pricesResponse.safeParse(await request(`/price/v3?ids=${chunk.map(encodeURIComponent).join(',')}`));
        if (!payload.success) continue;
        for (const [mint, item] of Object.entries(payload.data)) {
          if (!Number.isFinite(item.usdPrice) || item.usdPrice <= 0) continue;
          out[mint] = { priceUsd: String(item.usdPrice), observedAt, provider: 'jupiter', liquidityUsd: null };
        }
      }
      return out;
    },
    async search(query, limit) {
      const trimmed = query.trim();
      if (!trimmed) return [];
      const payload = searchResponse.safeParse(await request(`/tokens/v2/search?query=${encodeURIComponent(trimmed)}`));
      if (!payload.success) return [];
      return payload.data
        .sort((a, b) => (b.liquidity ?? 0) - (a.liquidity ?? 0))
        .slice(0, limit)
        .map(item => mapToken(item));
    },
    async trending(tags, limit) {
      const payload = searchResponse.safeParse(await request(`/tokens/v2/tag?query=${tags.join(',')}`));
      if (!payload.success) return [];
      return payload.data
        .sort((a, b) => (b.daily_volume ?? 0) - (a.daily_volume ?? 0))
        .slice(0, limit)
        .map((item, index): TrendingToken => ({ ...mapToken(item), rank: index + 1, tier: 'verified' }));
    },
    async latest(limit) {
      const payload = searchResponse.safeParse(await request('/tokens/v2/recent'));
      if (!payload.success) return [];
      return payload.data.slice(0, limit).map(item => mapToken(item));
    },
    async tokenMarket(mint) {
      const payload = searchResponse.safeParse(await request(`/tokens/v2/search?query=${encodeURIComponent(mint)}`));
      if (!payload.success) return null;
      const item = payload.data.find(entry => entry.id === mint);
      if (!item) return null;
      const observedAt = new Date(now()).toISOString();
      const prices = await this.prices([mint]).catch((): Record<string, { priceUsd: string }> => ({}));
      const price = prices[mint];
      // Jupiter publishes price, liquidity and daily volume only. Every other
      // metric is explicitly absent rather than filled with a plausible value.
      const market: TokenMarket = {
        mint,
        name: item.name ?? null,
        symbol: item.symbol ?? null,
        imageUrl: item.icon ?? null,
        priceUsd: price?.priceUsd ?? null,
        priceChange24hPct: null,
        volume24hUsd: item.daily_volume !== undefined ? String(item.daily_volume) : null,
        liquidityUsd: item.liquidity !== undefined ? String(item.liquidity) : null,
        marketCapUsd: null,
        fdvUsd: null,
        holderCount: null,
        pairAddress: null,
        dexId: null,
        pairCreatedAt: item.created_at ?? null,
        pairAgeSeconds: item.created_at ? Math.max(0, Math.floor((now() - new Date(item.created_at).getTime()) / 1000)) : null,
        changes: { ...UNKNOWN_CHANGES },
        volumes: { ...UNKNOWN_VOLUMES, h24Usd: item.daily_volume !== undefined ? String(item.daily_volume) : null },
        txns24h: null,
        observedAt,
        freshness: 'fresh',
        provider: 'jupiter',
      };
      return market;
    },
  };
}

function mapToken(item: z.infer<typeof tokenInfo>): TokenSearchResult {
  const pairAgeSeconds = item.created_at ? Math.max(0, Math.floor((Date.now() - new Date(item.created_at).getTime()) / 1000)) : null;
  return {
    mint: item.id,
    name: item.name ?? null,
    symbol: item.symbol ?? null,
    imageUrl: item.icon ?? null,
    liquidityUsd: item.liquidity !== undefined ? String(item.liquidity) : null,
    volume24hUsd: item.daily_volume !== undefined ? String(item.daily_volume) : null,
    priceUsd: null,
    priceChange24hPct: null,
    marketCapUsd: null,
    fdvUsd: null,
    pairAgeSeconds,
    changes: { ...UNKNOWN_CHANGES },
    volumes: { ...UNKNOWN_VOLUMES, h24Usd: item.daily_volume !== undefined ? String(item.daily_volume) : null },
    txns24h: null,
    dexId: null,
    observedAt: new Date().toISOString(),
    ageDays: item.created_at ? Math.max(0, Math.floor((Date.now() - new Date(item.created_at).getTime()) / 86_400_000)) : null,
    provider: 'jupiter',
  };
}
