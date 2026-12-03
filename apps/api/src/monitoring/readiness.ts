import pg from 'pg';
import { Redis } from 'ioredis';

export type DependencyState = 'ok' | 'unavailable' | 'not_configured';
export type Readiness = { database: DependencyState; redis: DependencyState };
export interface ReadinessProbe {
  check(): Promise<Readiness>;
  close(): Promise<void>;
}

function deadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([promise, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Dependency probe timed out')), ms); })])
    .finally(() => clearTimeout(timer));
}

/** Readiness only; no persistence, migration or background processing is implied. */
export function createReadinessProbe(databaseUrl?: string, redisUrl?: string): ReadinessProbe {
  const pool = databaseUrl ? new pg.Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 2000, query_timeout: 2000, idleTimeoutMillis: 5000 }) : undefined;
  // Idle connections can fail independently of a query. Never log a connection string.
  pool?.on('error', () => {});
  let inflight: Promise<Readiness> | undefined;
  async function checkDatabase(): Promise<DependencyState> {
    if (!pool) return 'not_configured';
    try { await pool.query('SELECT 1'); return 'ok'; } catch { return 'unavailable'; }
  }
  async function checkRedis(): Promise<DependencyState> {
    if (!redisUrl) return 'not_configured';
    const client = new Redis(redisUrl, { lazyConnect: true, connectTimeout: 2000, enableOfflineQueue: false, maxRetriesPerRequest: 0, retryStrategy: () => null });
    client.on('error', () => {});
    try {
      await deadline((async () => { await client.connect(); return client.ping(); })(), 3000);
      return 'ok';
    } catch { return 'unavailable'; } finally { client.disconnect(); }
  }
  return {
    check() {
      // Prevent concurrent readiness requests from exhausting database connections.
      if (!inflight) inflight = Promise.all([checkDatabase(), checkRedis()]).then(([database, redis]) => ({ database, redis })).finally(() => { inflight = undefined; });
      return inflight;
    },
    async close() { if (inflight) await inflight; await pool?.end(); },
  };
}
