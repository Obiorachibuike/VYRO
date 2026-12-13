import { z } from 'zod';
import { and, eq, desc } from 'drizzle-orm';
import { address } from '@solana/kit';
import type { AppContext } from '../app.js';
import { AppError } from '../errors.js';
import { requireUser } from '../http/context.js';
import { watchlistItems, watchlists } from '../db/schema.js';

/** Watchlists: per-user, persistent, unique-per-mint, backed by real market metadata on read. */
export function registerWatchlistRoutes(context: AppContext): void {
  const { app, database, market } = context;

  function requireDb() {
    if (!database.db) throw new AppError('SERVICE_NOT_CONFIGURED', { details: { dependency: 'database' } });
    return database.db;
  }

  async function defaultWatchlist(userId: string) {
    const db = requireDb();
    const existing = await db.select({ id: watchlists.id }).from(watchlists)
      .where(and(eq(watchlists.userId, userId), eq(watchlists.name, 'Default'))).limit(1);
    if (existing[0]) return existing[0].id;
    const created = await db.insert(watchlists).values({ userId, name: 'Default' }).onConflictDoNothing()
      .returning({ id: watchlists.id });
    if (created[0]) return created[0].id;
    const again = await db.select({ id: watchlists.id }).from(watchlists)
      .where(and(eq(watchlists.userId, userId), eq(watchlists.name, 'Default'))).limit(1);
    if (!again[0]) throw new AppError('INTERNAL_ERROR');
    return again[0].id;
  }

  app.get('/v1/watchlist', async (request) => {
    const user = requireUser(request);
    const db = requireDb();
    const watchlistId = await defaultWatchlist(user.userId);
    const rows = await db.select({ mint: watchlistItems.mint, createdAt: watchlistItems.createdAt })
      .from(watchlistItems).where(eq(watchlistItems.watchlistId, watchlistId))
      .orderBy(desc(watchlistItems.createdAt)).limit(100);
    const enriched = await Promise.all(rows.map(async row => {
      const snapshot = await market.tokenMarket(row.mint).catch(() => null);
      return {
        mint: row.mint,
        addedAt: row.createdAt.toISOString(),
        market: snapshot
          ? { symbol: snapshot.symbol, name: snapshot.name, priceUsd: snapshot.priceUsd, liquidityUsd: snapshot.liquidityUsd, priceChange24hPct: snapshot.priceChange24hPct, observedAt: snapshot.observedAt, provider: snapshot.provider, freshness: snapshot.freshness }
          : null,
      };
    }));
    return { cluster: 'mainnet-beta', items: enriched };
  });

  app.post('/v1/watchlist', async (request) => {
    const user = requireUser(request);
    const db = requireDb();
    const body = z.object({ mint: z.string().min(32).max(44) }).parse(request.body ?? {});
    try { address(body.mint); } catch { throw new AppError('TOKEN_MINT_INVALID'); }
    const watchlistId = await defaultWatchlist(user.userId);
    await db.insert(watchlistItems).values({ watchlistId, mint: body.mint }).onConflictDoNothing();
    return { mint: body.mint, watching: true };
  });

  app.delete<{ Params: { mint: string } }>('/v1/watchlist/:mint', async (request) => {
    const user = requireUser(request);
    const db = requireDb();
    try { address(request.params.mint); } catch { throw new AppError('TOKEN_MINT_INVALID'); }
    const watchlistId = await defaultWatchlist(user.userId);
    await db.delete(watchlistItems).where(and(eq(watchlistItems.watchlistId, watchlistId), eq(watchlistItems.mint, request.params.mint)));
    return { mint: request.params.mint, watching: false };
  });
}
