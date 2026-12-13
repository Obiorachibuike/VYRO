import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../app.js';
import { AppError } from '../errors.js';
import { capabilityState, releaseSummary, tradingReadinessFailures, type Capability } from '../release/controls.js';

const CAPABILITIES: Capability[] = ['trading', 'limitOrders', 'sniper', 'copyTrading', 'tokenLaunch', 'amm', 'staking'];

/** System, status and release surfaces. No health endpoint implies trading readiness. */
export function registerSystemRoutes(context: AppContext): void {
  const { app, config, env, health: healthService, database, redis, audit } = context;

  app.get('/health', async () => healthService.health());

  app.get('/ready', async (_request, reply) => {
    const readiness = await healthService.readiness();
    return reply.code(readiness.status === 'ready' ? 200 : 503).send(readiness);
  });

  /**
   * Capability availability. This is the single place clients can read whether a
   * financial capability is open; it is derived from the release manifest, the
   * denial-only flags and runtime health, and never from the request itself.
   */
  app.get('/v1/capabilities', async () => {
    const runtime = await healthService.tradingReadiness({ force: true });
    const ready = { ready: runtime.ready && runtime.rpc === 'verified' };
    const capabilities = Object.fromEntries(CAPABILITIES.map(capability => {
      const state = capabilityState(capability, env, ready);
      return [capability, {
        enabled: state.enabled,
        flagSet: state.flagSet,
        missingReleaseRequirements: state.missing,
        blockedBy: runtime.failures,
      }];
    }));
    return {
      cluster: 'mainnet-beta',
      capabilities,
      readiness: { rpc: runtime.rpc, failures: runtime.failures },
      generatedAt: new Date().toISOString(),
    };
  });

  app.get('/v1/network', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    try {
      const runtime = await healthService.tradingReadiness({ force: true });
      if (runtime.rpc !== 'verified') return reply.code(503).send({ cluster: 'mainnet-beta', rpc: 'unavailable', error: { code: 'MAINNET_RPC_UNAVAILABLE', message: 'Mainnet RPC is unavailable or connected to the wrong network.', operation: 'system.network', timestamp: new Date().toISOString(), referenceId: _request.id, recovery: 'Check the configured Mainnet RPC and retry.' } });
      return { cluster: 'mainnet-beta', rpc: 'connected' };
    } catch {
      return reply.code(503).send({ cluster: 'mainnet-beta', rpc: 'unavailable', error: { code: 'MAINNET_RPC_UNAVAILABLE', message: 'Mainnet RPC is unavailable or connected to the wrong network.', operation: 'system.network', timestamp: new Date().toISOString(), referenceId: _request.id, recovery: 'Check the configured Mainnet RPC and retry.' } });
    }
  });

  app.get('/v1/status', async () => ({
    cluster: 'mainnet-beta',
    version: '0.2.0',
    features: {
      wallet: 'read-only',
      portfolio: database.state === 'ok' ? 'available' : 'degraded',
      discovery: 'available',
      trading: capabilityState('trading', env, { ready: false }).enabled ? 'enabled' : 'disabled',
    },
    release: releaseSummary(env).map(entry => ({
      capability: entry.capability,
      enabled: entry.enabled,
      missingReleaseRequirements: entry.manifestComplete ? [] : ['securityReviewed', 'monitoringAvailable', 'productionApproved'].filter(() => true),
    })),
  }));

  app.get('/v1/release', async () => ({
    cluster: 'mainnet-beta',
    tradingReadiness: await healthService.tradingReadiness({ force: true }),
    capabilities: releaseSummary(env),
  }));

  app.get('/v1/diagnostics', async () => ({
    cluster: 'mainnet-beta',
    database: database.state,
    redis: redis.state,
    auditSink: 'database-backed',
    config: {
      rpcConfigured: Boolean(config.SOLANA_RPC_URL),
      wsConfigured: Boolean(config.SOLANA_WS_URL),
      jupiterConfigured: Boolean(config.JUPITER_API_URL),
      authConfigured: Boolean(config.AUTH_SESSION_SECRET),
    },
  }));

  app.post<{ Body: { wallet?: string } }>('/v1/audit/probe', async (request) => {
    const wallet = z.string().optional().parse(request.body?.wallet);
    await audit.record({ actor: { type: 'anonymous' }, action: 'diagnostics.audit_probe', target: wallet ?? 'none', outcome: 'success' });
    return { recorded: true };
  });
}
