import type { Config } from '../config.js';
import type { DatabaseHandle } from '../db/client.js';
import type { RedisHandle } from '../db/redis.js';
import { verifyMainnet } from '../solana/network.js';
import { tradingReadinessFailures, type TradingReadiness } from '../release/controls.js';

export type DependencyState = 'ok' | 'unavailable' | 'not_configured' | 'migrations_pending';

export type HealthReport = {
  production: string;
  status: 'ok';
  service: 'vyro-api';
  cluster: 'mainnet-beta';
  version: string;
  uptimeSeconds: number;
};

export type ReadinessReport = {
  production: string;
  status: 'ready' | 'not_ready';
  cluster: 'mainnet-beta';
  dependencies: { database: DependencyState; redis: DependencyState };
  migrations: DatabaseState;
};

type DatabaseState = DependencyState;

export type TradingReadinessReport = {
  production: string;
  ready: boolean;
  cluster: 'mainnet-beta';
  rpc: 'verified' | 'unverified' | 'unchecked';
  failures: string[];
  /** Capabilities are enumerated explicitly so no client infers availability. */
  capabilities: Record<string, 'enabled' | 'disabled'>;
};

export interface HealthService {
  health(): HealthReport;
  readiness(): Promise<ReadinessReport>;
  tradingReadiness(options?: { force?: boolean }): Promise<TradingReadinessReport>;
  rpcStatus(): { verified: boolean; checkedAt: number | null };
  close(): Promise<void>;
}

const RPC_RECHECK_MS = 60_000;

/**
 * Health vs readiness vs trading readiness:
 *  - `health` is process liveness. It says nothing about dependencies.
 *  - `readiness` covers storage: can this process serve persisted features?
 *  - `tradingReadiness` adds verified Mainnet RPC identity and provider checks.
 *    It is the only signal that may gate financial surfaces, and it never
 *    enables a capability by itself: release gates do.
 */
export function createHealthService(
  config: Config,
  database: DatabaseHandle,
  redis: RedisHandle,
  options: { rpcCheck?: () => Promise<void>; version?: string; now?: () => number; capabilities?: () => Record<string, 'enabled' | 'disabled'> } = {},
): HealthService {
  const startedAt = Date.now();
  const now = options.now ?? Date.now;
  const rpcCheck = options.rpcCheck ?? (async () => {
    const { createMainnetRpc } = await import('../solana/network.js');
    await verifyMainnet(createMainnetRpc(config.SOLANA_RPC_URL), AbortSignal.timeout(8000));
  });
  let rpcVerified = false;
  let rpcCheckedAt: number | null = null;
  let inflight: Promise<void> | null = null;

  async function checkRpc(force: boolean) {
    const fresh = rpcCheckedAt !== null && now() - rpcCheckedAt < RPC_RECHECK_MS;
    if (!force && fresh) return;
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        await rpcCheck();
        rpcVerified = true;
      } catch {
        rpcVerified = false;
      } finally {
        rpcCheckedAt = now();
        inflight = null;
      }
    })();
    return inflight;
  }

  const readiness = async (): Promise<ReadinessReport> => {
    const [databaseState, redisState] = await Promise.all([database.probe(), redis.probe()]);
    const status = databaseState === 'ok' && redisState === 'ok' ? 'ready' : 'not_ready';
    return {
      production: 'vyro-mainnet',
      status,
      cluster: 'mainnet-beta',
      dependencies: { database: databaseState, redis: redisState },
      migrations: databaseState,
    };
  };

  return {
    health: () => ({
      production: 'vyro-mainnet',
      status: 'ok',
      service: 'vyro-api',
      cluster: 'mainnet-beta',
      version: options.version ?? '0.2.0',
      uptimeSeconds: Math.round((now() - startedAt) / 1000),
    }),
    readiness,
    async tradingReadiness(optionsArg = {}) {
      await checkRpc(optionsArg.force === true);
      const report = await readiness();
      const readinessInput: TradingReadiness = {
        rpcVerified,
        databaseReady: report.dependencies.database === 'ok',
        redisReady: report.dependencies.redis === 'ok',
        providersConfigured: Boolean(config.JUPITER_API_URL && config.JUPITER_API_KEY) || config.JUPITER_API_URL.startsWith('https://lite-api.jup.ag'),
      };
      const failures = tradingReadinessFailures(readinessInput);
      return {
        production: 'vyro-mainnet',
        ready: failures.length === 0,
        cluster: 'mainnet-beta',
        rpc: rpcCheckedAt === null ? 'unchecked' : rpcVerified ? 'verified' : 'unverified',
        failures,
        capabilities: options.capabilities?.() ?? {},
      };
    },
    rpcStatus: () => ({ verified: rpcVerified, checkedAt: rpcCheckedAt }),
    async close() {
      await Promise.all([database.close(), redis.close()]);
    },
  };
}
