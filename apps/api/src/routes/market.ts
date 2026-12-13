import { z } from 'zod';
import type { AppContext } from '../app.js';
import { AppError } from '../errors.js';
import { assessToken } from '../risk/engine.js';
import { validateAddress } from '../wallet/balance.js';
import { createHolderReader } from '../wallet/holders.js';
import type { MintObservation } from '../wallet/mint.js';
import { DISCOVERY_SORTS, type DiscoverySort } from '../market/types.js';

const mintParam = z.object({ mint: z.string().min(32).max(44) });
const searchQuery = z.object({ q: z.string().min(2).max(60), limit: z.coerce.number().int().min(1).max(30).optional() });

/**
 * Discovery, search, token detail and risk analysis.
 *
 * Every response distinguishes provider facts (`observedAt`, `provider`) from
 * derived estimates, and no endpoint fabricates a value for a missing field.
 */
export function registerMarketRoutes(context: AppContext): void {
  const { app, market, mint, config, redis } = context;
  const holders = createHolderReader(config.SOLANA_RPC_URL);

  /**
   * Discovery: one endpoint for every ordering the UI offers.
   *
   * Trending and latest keep their historical response shape for existing
   * callers; the new shape adds exact pair age, multi-horizon changes, volumes
   * and trade counts so the UI can render real columns instead of estimating.
   */
  app.get('/v1/markets/discover', async (request) => {
    const query = z.object({
      sort: z.enum(DISCOVERY_SORTS).default('trending'),
      limit: z.coerce.number().int().min(1).max(30).default(20),
    }).parse(request.query ?? {});
    const page = await market.discovery(query.sort as DiscoverySort, query.limit);
    return { cluster: 'mainnet-beta', ...page, retrievedAt: new Date().toISOString() };
  });

  app.get('/v1/markets/trending', async (request) => {
    const query = z.object({ limit: z.coerce.number().int().min(1).max(30).optional() }).parse(request.query ?? {});
    const rows = await market.trending('trending', query.limit ?? 12);
    return {
      cluster: 'mainnet-beta',
      provider: 'dexscreener+jupiter',
      retrievedAt: new Date().toISOString(),
      tokens: rows,
      note: 'Ranking uses provider-supplied public boost signals and observed liquidity. Ranks are not investment recommendations.',
    };
  });

  app.get('/v1/markets/latest', async (request) => {
    const query = z.object({ limit: z.coerce.number().int().min(1).max(30).optional() }).parse(request.query ?? {});
    const rows = await market.trending('latest', query.limit ?? 12);
    return {
      cluster: 'mainnet-beta',
      provider: 'dexscreener',
      retrievedAt: new Date().toISOString(),
      tokens: rows,
      note: 'Pairs created within the last 14 days that are present in public provider feeds. New tokens are especially high risk.',
    };
  });

  app.get('/v1/markets/search', async (request) => {
    const query = searchQuery.parse(request.query ?? {});
    const results = await market.search(query.q, query.limit ?? 15);
    return {
      cluster: 'mainnet-beta',
      query: query.q,
      retrievedAt: new Date().toISOString(),
      results,
      note: 'Search covers provider-indexed Solana pairs only. Absence from these results does not mean a mint is invalid.',
    };
  });

  /** Token detail: on-chain mint facts + provider market data + optional risk analysis. */
  app.get<{ Params: { mint: string } }>('/v1/tokens/:mint', async (request) => {
    const params = mintParam.parse(request.params);
    try { validateAddress(params.mint); } catch { throw new AppError('TOKEN_MINT_INVALID'); }

    const cacheKey = `token:${params.mint}`;
    const [marketData, mintObservation] = await Promise.allSettled([
      market.tokenMarket(params.mint),
      mint(params.mint),
    ]);
    const marketValue = marketData.status === 'fulfilled' ? marketData.value : null;
    const mintValue: MintObservation | null = mintObservation.status === 'fulfilled' ? mintObservation.value : null;

    if (!marketValue && !mintValue) {
      throw new AppError('TOKEN_NOT_FOUND', { details: { reason: 'unknown_mint' } });
    }

    const risk = assessToken({
      mint: mintValue,
      market: marketValue,
      holders: null,
      knownMalicious: false,
    });

    return {
      cluster: 'mainnet-beta',
      mint: params.mint,
      onChain: mintValue
        ? {
          program: mintValue.program,
          decimals: mintValue.decimals,
          supply: mintValue.supply,
          mintAuthority: mintValue.mintAuthority,
          freezeAuthority: mintValue.freezeAuthority,
          extensions: mintValue.extensions,
          metadata: mintValue.metadata,
          metadataVerified: Boolean(mintValue.metadata),
          observedSlot: mintValue.slot,
        }
        : null,
      market: marketValue,
      risk,
      dataQuality: {
        onChainAvailable: Boolean(mintValue),
        marketAvailable: Boolean(marketValue),
        providerCount: [mintValue ? 'solana-rpc' : null, marketValue ? marketValue.provider : null].filter(Boolean).length,
      },
      retrievedAt: new Date().toISOString(),
      cacheKey,
    };
  });

  app.get<{ Params: { mint: string } }>('/v1/tokens/:mint/risk', async (request) => {
    const params = mintParam.parse(request.params);
    try { validateAddress(params.mint); } catch { throw new AppError('TOKEN_MINT_INVALID'); }

    const [mintResult, marketResult, holdersResult] = await Promise.allSettled([
      mint(params.mint),
      market.tokenMarket(params.mint),
      holders(params.mint),
    ]);

    const assessment = assessToken({
      mint: mintResult.status === 'fulfilled' ? mintResult.value : null,
      market: marketResult.status === 'fulfilled' ? marketResult.value : null,
      holders: holdersResult.status === 'fulfilled' ? holdersResult.value : null,
      knownMalicious: false,
    });

    if (redis.client) {
      await redis.client.set(`risk:${params.mint}`, JSON.stringify(assessment), 'EX', 120).catch(() => {});
    }

    return {
      cluster: 'mainnet-beta',
      assessment,
      holderDistribution: holdersResult.status === 'fulfilled' ? holdersResult.value : null,
      retrieval: {
        mint: mintResult.status,
        market: marketResult.status,
        holders: holdersResult.status,
      },
    };
  });
}
