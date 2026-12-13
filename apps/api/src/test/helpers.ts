import { generateKeyPairSync, randomBytes, sign as edSign, type KeyObject } from 'node:crypto';
import { getAddressDecoder } from '@solana/kit';
import { buildApp, type AppDependencies, type BuiltApp } from '../app.js';
import { createDatabase, runMigrations, type DatabaseHandle } from '../db/client.js';
import { createRedis, type RedisHandle } from '../db/redis.js';
import { FakeRedisClient } from './fake-redis.js';

/**
 * Test fixtures.
 *
 * Every mocked transport is defined here, never in production modules. RPC
 * fixtures use `*.test.invalid` hosts and synthetic payloads; nothing here can
 * be reached from a production code path.
 */
export { MAINNET_GENESIS } from "../solana/network.js";
export const TEST_RPC = 'https://rpc.test.invalid';

export type TestWallet = { wallet: string; privateKey: KeyObject };

export function makeWallet(): TestWallet {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { wallet: base58PublicKey(publicKey), privateKey };
}

export async function signMessage(privateKey: KeyObject, message: string): Promise<string> {
  return edSign(null, Buffer.from(message, 'utf8'), privateKey).toString('base64');
}

export function base58PublicKey(publicKey: KeyObject): string {
  const der = publicKey.export({ type: 'spki', format: 'der' });
  const raw = new Uint8Array((der as Buffer).subarray(der.length - 32));
  return String(getAddressDecoder().decode(raw));
}

export type JsonRpcHandler = (method: string, params: unknown) => unknown | Promise<unknown>;

/** Fake JSON-RPC transport for Solana Kit clients. */
export function rpcFetch(handler: JsonRpcHandler): typeof fetch {
  return (async (_input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { id?: number; method: string; params?: unknown };
    // Solana Kit sends params positionally; surface them for assertions that
    // care about commitment and option objects.
    const params = Array.isArray(body.params) ? body.params : [];
    const result = await handler(body.method, params);
    if (result instanceof Response) return result;
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id ?? 1, result }), {
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
}

/** JSON API transport for market-data clients with substring routing. */
export function jsonFetch(routes: { match: string; body: unknown; status?: number }[]): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    for (const route of routes) {
      if (url.includes(route.match)) {
        const payload = typeof route.body === 'function' ? (route.body as () => unknown)() : route.body;
        return new Response(JSON.stringify(payload), { status: route.status ?? 200, headers: { 'content-type': 'application/json' } });
      }
    }
    return new Response(JSON.stringify({ error: 'unmatched route' }), { status: 404 });
  }) as typeof fetch;
}

/** Builds an app with injected dependencies: no database, no Redis, no network. */
export async function buildTestApp(env: NodeJS.ProcessEnv = {}, deps: AppDependencies = {}): Promise<BuiltApp> {
  return buildApp({ NODE_ENV: 'test', SOLANA_RPC_URL: TEST_RPC, LOG_LEVEL: 'silent', ...env }, deps);
}

/**
 * Integration harness using a real PostgreSQL server and (when configured) real
 * Redis. Migrations are applied by the harness itself so tests fail loudly if a
 * migration is missing rather than silently skipping schema assertions.
 */
/**
 * Real PostgreSQL + in-memory Redis substitute.
 *
 * The database is a genuine server with real migrations, which is what the
 * persistence tests must prove. Redis is substituted because rate limiting and
 * idempotency semantics are exercised through the same `Cache`/`RedisHandle`
 * interfaces the production code uses; CI additionally runs against real Redis.
 */
export function createFakeRedisHandle(): RedisHandle & { fake: FakeRedisClient } {
  const fake = new FakeRedisClient();
  return {
    fake,
    client: fake as unknown as RedisHandle['client'],
    state: 'ok',
    async probe() { return 'ok'; },
    async close() { fake.disconnect(); },
  };
}

export async function buildDatabaseApp(env: NodeJS.ProcessEnv = {}, deps: AppDependencies = {}): Promise<{ built: BuiltApp; database: DatabaseHandle; redis: RedisHandle }> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL required for database integration tests');
  await runMigrations(url);
  const database = createDatabase(url);
  const redis = deps.redis ?? (process.env.REDIS_URL ? createRedis(process.env.REDIS_URL) : createFakeRedisHandle());
  const built = await buildApp(
    {
      NODE_ENV: 'test',
      SOLANA_RPC_URL: TEST_RPC,
      LOG_LEVEL: 'silent',
      AUTH_SESSION_SECRET: randomBytes(32).toString('hex'),
      DATABASE_URL: url,
      ...env,
    },
    { ...deps, database, redis },
  );
  return { built, database, redis };
}

export async function withDatabaseApp<T>(
  fn: (harness: { built: BuiltApp; database: DatabaseHandle; redis: RedisHandle }) => Promise<T>,
  deps: AppDependencies = {},
): Promise<T> {
  const harness = await buildDatabaseApp({}, deps);
  try {
    return await fn(harness);
  } finally {
    await harness.built.app.close();
  }
}
