import { Redis } from 'ioredis';

export type RedisState = 'ok' | 'unavailable' | 'not_configured';

export interface RedisHandle {
  readonly client: Redis | undefined;
  state: RedisState;
  probe(): Promise<RedisState>;
  close(): Promise<void>;
}

/**
 * One lazy, reconnecting Redis client for cache, rate limiting and idempotency.
 * Readiness uses a separate throwaway connection so a saturated client cannot
 * mask a broken service.
 */
export function createRedis(redisUrl: string | undefined): RedisHandle {
  if (!redisUrl) {
    return {
      client: undefined,
      state: 'not_configured',
      async probe() { return 'not_configured'; },
      async close() {},
    };
  }
  const client = new Redis(redisUrl, {
    lazyConnect: false,
    connectTimeout: 3000,
    maxRetriesPerRequest: 2,
    enableOfflineQueue: true,
    retryStrategy: times => Math.min(times * 250, 3000),
  });
  // Reconnect loops must never surface as unhandled errors or crash the process.
  client.on('error', () => {});
  const handle: RedisHandle = {
    client,
    state: 'unavailable',
    async probe() {
      const probe = new Redis(redisUrl, {
        lazyConnect: true, connectTimeout: 2000, enableOfflineQueue: false,
        maxRetriesPerRequest: 0, retryStrategy: () => null,
      });
      probe.on('error', () => {});
      try {
        await withDeadline(probe.connect().then(() => probe.ping()), 2500);
        handle.state = 'ok';
      } catch {
        handle.state = 'unavailable';
      } finally {
        probe.disconnect();
      }
      return handle.state;
    },
    async close() {
      client.disconnect();
    },
  };
  return handle;
}

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('deadline')), ms); }),
  ]).finally(() => clearTimeout(timer));
}

/** Cache helpers that degrade to a miss instead of throwing when Redis is down. */
export interface Cache {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  /** Atomic "only proceed once": returns true when the key was created. */
  reserveForIdempotency(key: string, ttlSeconds: number): Promise<boolean>;
}

export function createCache(handle: RedisHandle): Cache {
  return {
    async get<T>(key: string): Promise<T | null> {
      if (!handle.client) return null;
      try {
        const raw = await handle.client.get(key);
        return raw === null ? null : (JSON.parse(raw) as T);
      } catch { return null; }
    },
    async set<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
      if (!handle.client) return;
      try { await handle.client.set(key, JSON.stringify(value), 'EX', ttlSeconds); } catch { /* cache miss is acceptable */ }
    },
    async reserveForIdempotency(key: string, ttlSeconds: number): Promise<boolean> {
      if (!handle.client) return false;
      try { return (await handle.client.set(key, '1', 'EX', ttlSeconds, 'NX')) === 'OK'; } catch { return false; }
    },
  };
}
