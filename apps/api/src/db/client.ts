import pg from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { sql } from 'drizzle-orm';
import { fileURLToPath } from 'node:url';
import * as schema from './schema.js';

export type Database = NodePgDatabase<typeof schema>;

export type DatabaseState = 'ok' | 'unavailable' | 'not_configured' | 'migrations_pending';

export interface DatabaseHandle {
  readonly pool: pg.Pool;
  readonly db: Database;
  /** Null until the first probe runs. */
  state: DatabaseState;
  probe(): Promise<DatabaseState>;
  close(): Promise<void>;
}

const MIGRATIONS_DIR = fileURLToPath(new URL('../../drizzle', import.meta.url));

/**
 * Owns the only PostgreSQL pool in the API process.
 *
 * `migrationState` distinguishes "the database is reachable" from "the schema
 * this build requires has been applied". A reachable database with a missing
 * migration must never be reported as ready: queries would fail at runtime.
 */
export function createDatabase(databaseUrl: string | undefined): DatabaseHandle {
  if (!databaseUrl) {
    return {
      pool: undefined as unknown as pg.Pool,
      db: undefined as unknown as Database,
      state: 'not_configured',
      async probe() { return 'not_configured'; },
      async close() {},
    };
  }
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: Number(process.env.DATABASE_POOL_MAX ?? 10),
    connectionTimeoutMillis: 3000,
    idleTimeoutMillis: 30_000,
    query_timeout: 10_000,
    application_name: 'vyro-api',
  });
  // An idle backend can die independently of a query; never let it crash the process.
  pool.on('error', () => {});
  const db = drizzle(pool, { schema });
  const handle: DatabaseHandle = {
    pool,
    db,
    state: 'unavailable',
    async probe() {
      try {
        await pool.query('SELECT 1');
        const applied = await pool.query<{ count: string }>(`SELECT count(*)::text AS count FROM drizzle.__drizzle_migrations`).catch(() => null);
        const expected = await migrationCount();
        handle.state = applied === null || Number(applied.rows[0]?.count ?? 0) < expected ? 'migrations_pending' : 'ok';
      } catch {
        handle.state = 'unavailable';
      }
      return handle.state;
    },
    async close() {
      await pool.end().catch(() => {});
    },
  };
  return handle;
}

/** Number of migration files in source control, used by the explicit migrate command. */
export async function countMigrationFiles(): Promise<number> {
  return migrationCount();
}

async function migrationCount(): Promise<number> {
  const { readdir } = await import('node:fs/promises');
  const entries = await readdir(MIGRATIONS_DIR).catch(() => [] as string[]);
  return entries.filter(name => name.endsWith('.sql')).length;
}

/**
 * Applies pending migrations. Only invoked by the explicit `db:migrate` command
 * or an operator-approved startup flag; never automatically on request paths.
 */
export async function runMigrations(databaseUrl: string): Promise<void> {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 5000 });
  pool.on('error', () => {});
  try {
    await pool.query('CREATE SCHEMA IF NOT EXISTS drizzle');
    await migrate(drizzle(pool, { schema }), { migrationsFolder: MIGRATIONS_DIR });
    const version = await pool.query<{ version: string }>('SELECT version() AS version');
    void version;
  } finally {
    await pool.end().catch(() => {});
  }
}

/** Cheap liveness-style check used by readiness probes. */
export async function canQuery(db: Database): Promise<boolean> {
  try {
    await db.execute(sql`select 1`);
    return true;
  } catch {
    return false;
  }
}

export { schema };
