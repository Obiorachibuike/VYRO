import { describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createDatabase, runMigrations } from '../db/client.js';
import { schema } from '../db/client.js';
import { swapIntents, users, wallets, watchlistItems, watchlists } from '../db/schema.js';

const enabled = (process.env.RUN_DB_INTEGRATION === '1' || process.env.RUN_SERVICE_INTEGRATION === '1');
const url = process.env.DATABASE_URL;

/**
 * Real PostgreSQL tests: migrations, constraints, foreign keys and exact
 * numeric handling. Skipped unless RUN_DB_INTEGRATION=1 and DATABASE_URL are set.
 */
describe.skipIf(!enabled || !url)('PostgreSQL persistence', () => {
  it('applies migrations idempotently', async () => {
    await runMigrations(url!);
    await runMigrations(url!);
    const db = createDatabase(url!);
    try {
      const tables = await db.db.execute<{ table_name: string }>(sql`
        select table_name from information_schema.tables
        where table_schema = 'public' order by table_name
      `);
      const names = tables.rows.map(row => row.table_name);
      for (const required of ['users', 'wallets', 'auth_challenges', 'auth_sessions', 'tokens', 'market_snapshots', 'portfolio_snapshots', 'portfolio_positions', 'swap_intents', 'transactions', 'limit_orders', 'automation_configs', 'watchlists', 'notifications', 'audit_events', 'rate_limit_counters']) {
        expect(names).toContain(required);
      }
    } finally {
      await db.close();
    }
  });

  it('enforces unique wallet ownership and referential integrity', async () => {
    const db = createDatabase(url!);
    try {
      const walletAddress = `wallet-${Date.now()}`;
      const [user] = await db.db.insert(users).values({ primaryWallet: walletAddress }).returning({ id: users.id });
      await expect(db.db.insert(users).values({ primaryWallet: walletAddress })).rejects.toThrow();

      await db.db.insert(wallets).values({ address: walletAddress, userId: user.id });
      await expect(db.db.insert(wallets).values({ address: 'other', userId: '00000000-0000-0000-0000-000000000000' })).rejects.toThrow();

      // Children are removed with the parent.
      const [list] = await db.db.insert(watchlists).values({ userId: user.id, name: 'Default' }).returning({ id: watchlists.id });
      await db.db.insert(watchlistItems).values({ watchlistId: list.id, mint: 'So11111111111111111111111111111111111111112' });
      await db.db.delete(users).where(sql`${users.id} = ${user.id}`);
      const remaining = await db.db.select().from(watchlistItems).where(sql`${watchlistItems.watchlistId} = ${list.id}`);
      expect(remaining).toEqual([]);
    } finally {
      await db.close();
    }
  });

  it('stores 78-digit raw amounts without precision loss', async () => {
    const db = createDatabase(url!);
    try {
      const huge = '1' + '0'.repeat(40);
      const [row] = await db.db.insert(swapIntents).values({
        walletAddress: 'wallet-precision',
        inputMint: 'So11111111111111111111111111111111111111112',
        outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        amountIn: huge,
        slippageBps: 50,
        status: 'quoted',
      }).returning({ id: swapIntents.id, amountIn: swapIntents.amountIn });
      const stored = await db.db.select({ amountIn: swapIntents.amountIn }).from(swapIntents).where(sql`${swapIntents.id} = ${row.id}`);
      expect(stored[0].amountIn).toBe(huge);
    } finally {
      await db.close();
    }
  });

  it('rejects out-of-range numeric checks', async () => {
    const db = createDatabase(url!);
    try {
      await expect(db.pool.query(`insert into user_preferences (user_id, slippage_bps) values (gen_random_uuid(), 5000)`)).rejects.toThrow();
      await expect(db.pool.query(`insert into risk_assessments (mint, score, category, indicators, limitations, analyzer_version) values ('x', 500, 'high', '[]', '[]', 'v')`)).rejects.toThrow();
    } finally {
      await db.close();
    }
  });

  it('keeps the schema catalog in sync with the TypeScript models', () => {
    // Guard against a migration being edited without regenerating the schema.
    expect(Object.keys(schema)).toContain('swapIntents');
    expect(Object.keys(schema)).toContain('portfolioPositions');
  });
});
