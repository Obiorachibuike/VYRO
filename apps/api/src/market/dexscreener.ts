import { z } from 'zod';
import { AppError } from '../errors.js';
import type { Changes, HolderDistribution, MarketProvider, TokenMarket, TokenSearchResult, TradeCounts, TrendingToken, Volumes } from './types.js';

const pair = z.object({
  chainId: z.string(),
  dexId: z.string().optional(),
  url: z.string().optional(),
  pairAddress: z.string().optional(),
  baseToken: z.object({ address: z.string(), name: z.string().optional(), symbol: z.string().optional() }),
  priceUsd: z.string().optional(),
  info: z.object({ imageUrl: z.string().optional() }).optional(),
  txns: z.object({
    m5: z.object({ buys: z.number(), sells: z.number() }).optional(),
    h1: z.object({ buys: z.number(), sells: z.number() }).optional(),
    h6: z.object({ buys: z.number(), sells: z.number() }).optional(),
    h24: z.object({ buys: z.number(), sells: z.number() }).optional(),
  }).optional(),
  volume: z.object({
    m5: z.number().optional(), h1: z.number().optional(), h6: z.number().optional(), h24: z.number().optional(),
  }).optional(),
  priceChange: z.object({
    m5: z.number().optional(), h1: z.number().optional(), h6: z.number().optional(), h24: z.number().optional(),
  }).optional(),
  liquidity: z.object({ usd: z.number().optional(), base: z.number().optional(), quote: z.number().optional() }).optional(),
  fdv: z.number().optional(),
  marketCap: z.number().optional(),
  pairCreatedAt: z.number().optional(),
});

const searchResponse = z.object({ pairs: z.array(pair).nullable().optional() });
const tokenResponse = z.object({ pairs: z.array(pair).nullable().optional() });

export type DexScreenerOptions = {
  baseUrl: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Age beyond which data is labelled stale rather than dropped. */
  staleAfterMs?: number;
};

/**
 * DEX Screener adapter.
 *
 * Observations are labelled with the time the provider was queried: the API
 * does not publish per-row observation timestamps, so freshness is bounded by
 * our own request time. Rows from other chains are always discarded.
 */
export function createDexScreenerProvider(options: DexScreenerOptions): MarketProvider & { holders?(mint: string): Promise<HolderDistribution | null> } {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const staleAfterMs = options.staleAfterMs ?? 120_000;

  async function request(path: string): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    try {
      const response = await fetchImpl(`${options.baseUrl}${path}`, {
        signal: controller.signal,
        headers: { accept: 'application/json', 'user-agent': 'vyro-api/0.2 (+https://vyro.app)' },
      });
      if (!response.ok) throw new AppError('MARKET_PROVIDER_FAILED');
      return await response.json();
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('MARKET_PROVIDER_FAILED', { cause: error });
    } finally {
      clearTimeout(timer);
    }
  }

  const observedAt = () => new Date(now()).toISOString();
  const freshnessFor = (createdAt: number | undefined): 'fresh' | 'stale' | 'unknown' => {
    if (createdAt === undefined) return 'unknown';
    return now() - createdAt > staleAfterMs ? 'stale' : 'fresh';
  };

  function priceFromPairs(pairs: z.infer<typeof pair>[]): number | null {
    const prices = pairs.map(item => (item.priceUsd ? Number(item.priceUsd) : NaN)).filter(value => Number.isFinite(value) && value > 0);
    if (prices.length === 0) return null;
    return prices.sort((a, b) => a - b)[0];
  }

  function sumNumbers(values: (number | undefined)[]): number | null {
    const present = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
    if (present.length === 0) return null;
    return present.reduce((total, value) => total + value, 0);
  }

  const num = (value: number | undefined): string | null => (value === undefined ? null : String(value));

  const changesOf = (item: z.infer<typeof pair>): Changes => ({
    m5Pct: num(item.priceChange?.m5),
    h1Pct: num(item.priceChange?.h1),
    h6Pct: num(item.priceChange?.h6),
    h24Pct: num(item.priceChange?.h24),
  });

  const volumesOf = (item: z.infer<typeof pair>): Volumes => ({
    m5Usd: num(item.volume?.m5),
    h1Usd: num(item.volume?.h1),
    h6Usd: num(item.volume?.h6),
    h24Usd: num(item.volume?.h24),
  });

  const txnsOf = (item: z.infer<typeof pair>): TradeCounts | null => {
    const h24 = item.txns?.h24;
    return h24 ? { buys: h24.buys, sells: h24.sells } : null;
  };

  function mapPair(item: z.infer<typeof pair>): TokenSearchResult {
    const pairAgeSeconds = item.pairCreatedAt ? Math.max(0, Math.floor((now() - item.pairCreatedAt) / 1000)) : null;
    return {
      mint: item.baseToken.address,
      name: item.baseToken.name ?? null,
      symbol: item.baseToken.symbol ?? null,
      imageUrl: item.info?.imageUrl ?? null,
      liquidityUsd: item.liquidity?.usd !== undefined ? String(item.liquidity.usd) : null,
      volume24hUsd: num(item.volume?.h24),
      priceUsd: item.priceUsd ?? null,
      priceChange24hPct: num(item.priceChange?.h24),
      marketCapUsd: num(item.marketCap),
      fdvUsd: num(item.fdv),
      ageDays: pairAgeSeconds === null ? null : Math.floor(pairAgeSeconds / 86_400),
      pairAgeSeconds,
      changes: changesOf(item),
      volumes: volumesOf(item),
      txns24h: txnsOf(item),
      dexId: item.dexId ?? null,
      observedAt: observedAt(),
      provider: 'dexscreener',
    };
  }

  async function pairsForMint(mint: string): Promise<z.infer<typeof pair>[]> {
    const payload = tokenResponse.safeParse(await request(`/latest/dex/tokens/${encodeURIComponent(mint)}`));
    if (!payload.success) return [];
    return (payload.data.pairs ?? []).filter(item => item.chainId === 'solana' && item.baseToken.address === mint);
  }

  return {
    name: 'dexscreener',
    async search(query, limit) {
      const trimmed = query.trim();
      if (!trimmed) return [];
      const payload = searchResponse.safeParse(await request(`/latest/dex/search?q=${encodeURIComponent(trimmed)}`));
      if (!payload.success) return [];
      const seen = new Set<string>();
      const results: TokenSearchResult[] = [];
      const sorted = (payload.data.pairs ?? [])
        .filter(item => item.chainId === 'solana')
        .sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0));
      for (const item of sorted) {
        if (seen.has(item.baseToken.address)) continue;
        seen.add(item.baseToken.address);
        results.push(mapPair(item));
        if (results.length >= limit) break;
      }
      return results;
    },
    async trending(_tiers, limit) {
      // DEX Screener's paid "trending" flags are not available on the public
      // API. The documented public token-boosts list is used instead and each
      // candidate is resolved to real pair data; nothing is synthesised.
      const boosts = z.array(z.object({ chainId: z.string(), tokenAddress: z.string(), icon: z.string().optional() }))
        .safeParse(await request('/token-boosts/latest/v1'));
      const mints = boosts.success
        ? [...new Set(boosts.data.filter(boost => boost.chainId === 'solana').map(boost => boost.tokenAddress))].slice(0, 12)
        : [];
      const out: TrendingToken[] = [];
      for (const mint of mints) {
        const pairs = await pairsForMint(mint).catch(() => []);
        if (pairs.length === 0) continue;
        const best = pairs.sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
        out.push({ ...mapPair(best), rank: out.length + 1, tier: 'boosted' });
        if (out.length >= limit) break;
      }
      return out;
    },
    async latest(limit) {
      const boosts = z.array(z.object({ chainId: z.string(), tokenAddress: z.string(), icon: z.string().optional() }))
        .safeParse(await request('/token-boosts/latest/v1'));
      const mints = boosts.success
        ? [...new Set(boosts.data.filter(boost => boost.chainId === 'solana').map(boost => boost.tokenAddress))].slice(0, 25)
        : [];
      const rows: (TokenSearchResult & { created: number })[] = [];
      for (const mint of mints) {
        const pairs = (await pairsForMint(mint).catch(() => [])).filter(item => item.pairCreatedAt);
        const freshest = pairs.sort((a, b) => (b.pairCreatedAt ?? 0) - (a.pairCreatedAt ?? 0))[0];
        if (!freshest?.pairCreatedAt) continue;
        if (now() - freshest.pairCreatedAt > 14 * 86_400_000) continue;
        rows.push({ ...mapPair(freshest), created: freshest.pairCreatedAt });
      }
      return rows.sort((a, b) => b.created - a.created).slice(0, limit).map(({ created, ...rest }) => { void created; return rest; });
    },
    async tokenMarket(mint) {
      const pairs = await pairsForMint(mint);
      if (pairs.length === 0) return null;
      const best = pairs.sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
      const price = priceFromPairs(pairs);
      const pairAgeSeconds = best.pairCreatedAt ? Math.max(0, Math.floor((now() - best.pairCreatedAt) / 1000)) : null;
      const market: TokenMarket = {
        mint,
        name: best.baseToken.name ?? null,
        symbol: best.baseToken.symbol ?? null,
        imageUrl: best.info?.imageUrl ?? null,
        priceUsd: price !== null ? String(price) : null,
        priceChange24hPct: num(best.priceChange?.h24),
        volume24hUsd: sumNumbers(pairs.map(p => p.volume?.h24))?.toString() ?? null,
        liquidityUsd: sumNumbers(pairs.map(p => p.liquidity?.usd))?.toString() ?? null,
        marketCapUsd: num(best.marketCap),
        fdvUsd: num(best.fdv),
        holderCount: null,
        pairAddress: best.pairAddress ?? null,
        dexId: best.dexId ?? null,
        pairCreatedAt: best.pairCreatedAt ? new Date(best.pairCreatedAt).toISOString() : null,
        pairAgeSeconds,
        changes: changesOf(best),
        volumes: volumesOf(best),
        txns24h: txnsOf(best),
        observedAt: observedAt(),
        freshness: freshnessFor(best.pairCreatedAt),
        provider: 'dexscreener',
      };
      return market;
    },
    async prices(mints) {
      const out: Record<string, { priceUsd: string; observedAt: string; provider: string; liquidityUsd: string | null }> = {};
      const unique = [...new Set(mints)].filter(Boolean);
      const chunks: string[][] = [];
      for (let index = 0; index < unique.length; index += 30) chunks.push(unique.slice(index, index + 30));
      for (const chunk of chunks) {
        const payload = tokenResponse.safeParse(await request(`/latest/dex/tokens/${chunk.map(encodeURIComponent).join(',')}`));
        if (!payload.success) continue;
        const grouped = new Map<string, z.infer<typeof pair>[]>();
        for (const item of payload.data.pairs ?? []) {
          if (item.chainId !== 'solana') continue;
          const list = grouped.get(item.baseToken.address) ?? [];
          list.push(item);
          grouped.set(item.baseToken.address, list);
        }
        for (const [mint, pairs] of grouped) {
          const price = priceFromPairs(pairs);
          if (price === null) continue;
          out[mint] = {
            priceUsd: String(price),
            observedAt: observedAt(),
            provider: 'dexscreener',
            liquidityUsd: sumNumbers(pairs.map(p => p.liquidity?.usd))?.toString() ?? null,
          };
        }
      }
      return out;
    },
  };
}
