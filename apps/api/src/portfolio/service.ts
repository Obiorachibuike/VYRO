import { and, desc, eq } from 'drizzle-orm';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import type { Cache } from '../db/redis.js';
import { portfolioPositions, portfolioSnapshots, tokens } from '../db/schema.js';
import type { BalanceReader } from '../wallet/balance.js';
import { aggregateByMint, type TokenAccountsReader } from '../wallet/token-accounts.js';
import { formatRawAmount, valueUsd } from '../solana/amounts.js';
import type { MarketRegistry } from '../market/registry.js';
import type { MintReader } from '../wallet/mint.js';
import { NATIVE_SOL_MINT } from '../solana/constants.js';

export type PositionValuation =
  | { mint: string; program: string; rawAmount: string; decimals: number; uiAmount: string; name: string | null; symbol: string | null; valueStatus: 'valued'; priceUsd: string; valueUsd: string; priceObservedAt: string; priceProvider: string }
  | { mint: string; program: string; rawAmount: string; decimals: number; uiAmount: string; name: string | null; symbol: string | null; valueStatus: 'unpriced' | 'stale' | 'metadata_unavailable'; priceUsd: string | null; valueUsd: null; note: string };

export type PortfolioView = {
  wallet: string;
  cluster: 'mainnet-beta';
  slot: string | null;
  commitment: 'finalized';
  sol: { lamports: string; uiAmount: string; valueUsd: string | null; valueStatus: 'valued' | 'unpriced' };
  positions: PositionValuation[];
  totals: { valuedUsd: string; unvaluedPositions: number; tokenCount: number };
  freshness: { observedAt: string; slotLag: string | null; stale: boolean };
  limitations: string[];
};

export type PortfolioDependencies = {
  db: Database | undefined;
  cache: Cache;
  config: Config;
  balance: BalanceReader;
  tokenAccounts: TokenAccountsReader;
  mintReader: MintReader;
  market: MarketRegistry;
  now?: () => Date;
};

const NATIVE_SOL = NATIVE_SOL_MINT;

/**
 * Portfolio assembly.
 *
 * - Amounts are exact raw integers from finalized RPC reads; UI strings are
 *   derived by integer division only.
 * - A position without a verified price is reported as `unpriced`, never valued
 *   at zero and never estimated.
 * - Stale prices (outside the freshness window) are labelled, not hidden.
 * - Persistence is optional: snapshots are recorded when the database is
 *   available, and the response never depends on that write succeeding.
 */
export function createPortfolioService(deps: PortfolioDependencies) {
  const now = deps.now ?? (() => new Date());

  async function snapshot(wallet: string, source: 'wallet_lookup' | 'user_refresh' = 'user_refresh'): Promise<PortfolioView> {
    const [balance, accounts] = await Promise.all([
      deps.balance(wallet),
      deps.tokenAccounts(wallet),
    ]);
    const holdings = aggregateByMint(accounts);
    const mints = [NATIVE_SOL, ...holdings.map(holding => holding.mint)];
    const prices = await deps.market.prices(mints).catch((): Record<string, { priceUsd: string; observedAt: string; provider: string; liquidityUsd: string | null }> => ({}));

    const metadata = await loadMetadata(holdings.map(holding => holding.mint));
    const positions: PositionValuation[] = [];
    const ttlMs = deps.config.JUPITER_QUOTE_TTL_SECONDS * 4000;

    for (const holding of holdings) {
      const meta = metadata.get(holding.mint) ?? null;
      const price = prices[holding.mint];
      const base = {
        mint: holding.mint,
        program: holding.program,
        rawAmount: holding.rawAmount,
        decimals: holding.decimals,
        uiAmount: formatRawAmount(holding.rawAmount, holding.decimals),
        name: meta?.name ?? null,
        symbol: meta?.symbol ?? null,
      };
      if (!price) {
        positions.push({ ...base, valueStatus: meta ? 'unpriced' : 'metadata_unavailable', priceUsd: null, valueUsd: null, note: meta ? 'No reliable price was returned by any configured provider.' : 'Metadata could not be verified and no reliable price was returned.' });
        continue;
      }
      const ageMs = now().getTime() - new Date(price.observedAt).getTime();
      const stale = Number.isFinite(ageMs) && ageMs > Math.max(ttlMs, 120_000);
      if (stale) {
        positions.push({ ...base, valueStatus: 'stale', priceUsd: null, valueUsd: null, note: `The last price observation is ${Math.round(ageMs / 1000)}s old; value is withheld rather than shown stale.` });
        continue;
      }
      try {
        positions.push({
          ...base,
          valueStatus: 'valued',
          priceUsd: price.priceUsd,
          valueUsd: valueUsd(BigInt(holding.rawAmount), holding.decimals, price.priceUsd),
          priceObservedAt: price.observedAt,
          priceProvider: price.provider,
        });
      } catch {
        positions.push({ ...base, valueStatus: 'unpriced', priceUsd: null, valueUsd: null, note: 'The provider price could not be applied exactly; no value is shown.' });
      }
    }

    positions.sort((a, b) => {
      const aValue = a.valueStatus === 'valued' ? Number(a.valueUsd) : -1;
      const bValue = b.valueStatus === 'valued' ? Number(b.valueUsd) : -1;
      return bValue - aValue;
    });

    const solPrice = prices[NATIVE_SOL];
    let solValueUsd: string | null = null;
    if (solPrice) {
      try { solValueUsd = valueUsd(BigInt(balance.lamports), 9, solPrice.priceUsd); } catch { solValueUsd = null; }
    }
    const totalValued = positions.reduce((total, position) => position.valueStatus === 'valued' ? total + Number(position.valueUsd) : total, 0);
    const valuedUsd = (totalValued + Number(solValueUsd ?? 0)).toFixed(8).replace(/\.?0+$/, '') || '0';
    const unvalued = positions.filter(position => position.valueStatus !== 'valued').length;

    const view: PortfolioView = {
      wallet,
      cluster: 'mainnet-beta',
      slot: balance.slot,
      commitment: 'finalized',
      sol: { lamports: balance.lamports, uiAmount: formatRawAmount(balance.lamports, 9), valueUsd: solValueUsd, valueStatus: solValueUsd ? 'valued' : 'unpriced' },
      positions,
      totals: { valuedUsd, unvaluedPositions: unvalued, tokenCount: positions.length },
      freshness: { observedAt: now().toISOString(), slotLag: null, stale: false },
      limitations: [
        'Balances are finalized RPC observations taken at one slot; they may change immediately after this response.',
        'Values cover only positions with a provider price inside the freshness window.',
        'Token-2022 transfer fees, transfer hooks and withheld amounts are not modelled.',
        'NFT-like zero-liquidity holdings are listed but never assigned a fabricated value.',
      ],
    };

    if (deps.db) {
      try {
        const inserted = await deps.db.insert(portfolioSnapshots).values({
          walletAddress: wallet, source, slot: BigInt(balance.slot), solLamports: balance.lamports,
          valuedUsd, unvaluedMints: unvalued, tokenCount: positions.length,
        }).returning({ id: portfolioSnapshots.id });
        const snapshotId = inserted[0]?.id;
        if (snapshotId && positions.length > 0) {
          await deps.db.insert(portfolioPositions).values(positions.map(position => ({
            snapshotId,
            mint: position.mint,
            program: position.program,
            rawAmount: position.rawAmount,
            decimals: position.decimals,
            priceUsd: position.valueStatus === 'valued' ? position.priceUsd : null,
            valueUsd: position.valueStatus === 'valued' ? position.valueUsd : null,
            valuationStatus: position.valueStatus,
          }))).onConflictDoNothing();
        }
      } catch { /* persistence is best-effort and never blocks the read model */ }
    }
    return view;
  }

  async function loadMetadata(mints: string[]): Promise<Map<string, { name: string | null; symbol: string | null }>> {
    const out = new Map<string, { name: string | null; symbol: string | null }>();
    if (mints.length === 0) return out;
    if (deps.db) {
      try {
        for (const mint of mints) {
          const rows = await deps.db.select({ name: tokens.name, symbol: tokens.symbol }).from(tokens).where(eq(tokens.mint, mint)).limit(1);
          if (rows[0] && (rows[0].name || rows[0].symbol)) out.set(mint, rows[0]);
        }
      } catch { /* fall through to RPC */ }
    }
    const missing = mints.filter(mint => !out.has(mint)).slice(0, 20);
    await Promise.all(missing.map(async mint => {
      const cached = await deps.cache.get<{ name: string | null; symbol: string | null }>(`meta:${mint}`);
      if (cached) { out.set(mint, cached); return; }
      try {
        const observation = await deps.mintReader(mint);
        const meta = observation.metadata;
        const value = { name: meta?.name ?? null, symbol: meta?.symbol ?? null };
        out.set(mint, value);
        await deps.cache.set(`meta:${mint}`, value, 3600);
        if (deps.db) {
          await deps.db.insert(tokens).values({
            mint, program: observation.program, decimals: observation.decimals,
            name: value.name, symbol: value.symbol, metadataSource: 'metaplex',
            metadataVerified: Boolean(meta), mintAuthorityDisabled: observation.mintAuthority === null,
            freezeAuthorityDisabled: observation.freezeAuthority === null, extensions: observation.extensions,
            observedSlot: observation.slot !== '0' ? BigInt(observation.slot) : null, observedAt: now(), updatedAt: now(),
          }).onConflictDoUpdate({
            target: tokens.mint,
            set: { name: value.name, symbol: value.symbol, decimals: observation.decimals, program: observation.program, metadataVerified: Boolean(meta), updatedAt: now() },
          }).catch(() => {});
        }
      } catch { /* metadata unavailable is surfaced per-position */ }
    }));
    return out;
  }

  async function history(wallet: string, limit: number) {
    if (!deps.db) return [];
    return deps.db.select({
      id: portfolioSnapshots.id,
      slot: portfolioSnapshots.slot,
      solLamports: portfolioSnapshots.solLamports,
      valuedUsd: portfolioSnapshots.valuedUsd,
      unvaluedMints: portfolioSnapshots.unvaluedMints,
      tokenCount: portfolioSnapshots.tokenCount,
      createdAt: portfolioSnapshots.createdAt,
    }).from(portfolioSnapshots)
      .where(eq(portfolioSnapshots.walletAddress, wallet))
      .orderBy(desc(portfolioSnapshots.createdAt))
      .limit(Math.min(limit, 100));
  }

  async function positionsForSnapshot(wallet: string, snapshotId: string) {
    if (!deps.db) return [];
    const owned = await deps.db.select({ id: portfolioSnapshots.id }).from(portfolioSnapshots)
      .where(and(eq(portfolioSnapshots.id, snapshotId), eq(portfolioSnapshots.walletAddress, wallet))).limit(1);
    if (!owned[0]) return [];
    return deps.db.select().from(portfolioPositions).where(eq(portfolioPositions.snapshotId, snapshotId));
  }

  return { snapshot, history, positionsForSnapshot };
}

export type PortfolioService = ReturnType<typeof createPortfolioService>;
