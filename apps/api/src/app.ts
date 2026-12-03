import Fastify from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { randomUUID } from 'node:crypto';
import { loadConfig } from './config.js';
import { createReadinessProbe, type ReadinessProbe } from './monitoring/readiness.js';
import { readDevnetBalance, validateAddress, type BalanceReader } from './wallet/balance.js';

export async function createApp(env: NodeJS.ProcessEnv = process.env, balanceReader: BalanceReader = readDevnetBalance, probe?: ReadinessProbe) {
  const config = loadConfig(env);
  const app = Fastify({ logger: true, genReqId: () => randomUUID() });
  await app.register(helmet);
  await app.register(rateLimit, { max: 100, timeWindow: '1 minute' });
  const readiness = probe ?? createReadinessProbe(config.DATABASE_URL, config.REDIS_URL);
  app.addHook('onClose', async () => { await readiness.close(); });
  app.get('/ready', async (_request, reply) => {
    const dependencies = await readiness.check();
    const ready = Object.values(dependencies).every(state => state === 'ok');
    return reply.code(ready ? 200 : 503).send({ status: ready ? 'ready' : 'not_ready', cluster: config.SOLANA_CLUSTER, dependencies });
  });
  app.get('/health', async () => ({ status: 'ok', service: 'vyro-api', cluster: config.SOLANA_CLUSTER }));
  app.get('/v1/status', async () => ({
    cluster: config.SOLANA_CLUSTER,
    // These are feature availability states, not provider health checks.
    features: { wallet: 'read-only', discovery: 'unavailable', trading: 'unavailable', portfolio: 'unavailable' },
  }));
  app.get<{ Params: { address: string } }>('/v1/wallets/:address/balance', async (request, reply) => {
    const operation = 'wallet.balance';
    const fail = (status: number, code: string, message: string, recovery: string) => reply.code(status).send({ error: { code, message, operation, timestamp: new Date().toISOString(), referenceId: request.id, recovery } });
    try { validateAddress(request.params.address); } catch {
      return fail(400, 'WALLET_ADDRESS_INVALID', 'The wallet address is invalid.', 'Enter a valid Solana public address.');
    }
    try {
      const balance = await balanceReader(request.params.address);
      return { address: request.params.address, cluster: 'devnet', commitment: 'finalized', ...balance };
    } catch (error) {
      request.log.error({ err: error, referenceId: request.id }, 'Devnet balance lookup failed');
      return fail(503, 'RPC_CONNECTION_FAILED', 'The Devnet balance could not be retrieved.', 'Retry later; check the Devnet RPC service if the issue persists.');
    }
  });
  app.setNotFoundHandler((request, reply) => reply.code(404).send({ error: { code: 'ROUTE_NOT_FOUND', message: 'This endpoint does not exist.', operation: request.method + ' ' + request.routeOptions.url, timestamp: new Date().toISOString(), referenceId: request.id, recovery: 'Check the endpoint and try again.' } }));
  app.setErrorHandler((error, request, reply) => {
    request.log.error({ err: error, referenceId: request.id }, 'Request failed');
    const limited = typeof error === 'object' && error !== null && 'statusCode' in error && error.statusCode === 429;
    reply.code(limited ? 429 : 500).send({ error: { code: limited ? 'RATE_LIMITED' : 'INTERNAL_ERROR', message: limited ? 'Too many requests.' : 'The request could not be completed.', operation: request.method + ' ' + (request.routeOptions.url ?? 'unknown'), timestamp: new Date().toISOString(), referenceId: request.id, recovery: limited ? 'Wait before retrying.' : 'Try again and contact support with the reference ID if the problem persists.' } });
  });
  return app;
}
