import Fastify from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { randomUUID } from 'node:crypto';
import { loadConfig } from './config.js';

export async function createApp(env: NodeJS.ProcessEnv = process.env) {
  const config = loadConfig(env);
  const app = Fastify({ logger: true, genReqId: () => randomUUID() });
  await app.register(helmet);
  await app.register(rateLimit, { max: 100, timeWindow: '1 minute' });
  app.get('/health', async () => ({ status: 'ok', service: 'vyro-api', cluster: config.SOLANA_CLUSTER }));
  app.get('/v1/status', async () => ({
    cluster: config.SOLANA_CLUSTER,
    // These are feature availability states, not provider health checks.
    features: { wallet: 'unavailable', discovery: 'unavailable', trading: 'unavailable', portfolio: 'unavailable' },
  }));
  app.setNotFoundHandler((request, reply) => reply.code(404).send({ error: { code: 'ROUTE_NOT_FOUND', message: 'This endpoint does not exist.', operation: request.method + ' ' + request.routeOptions.url, timestamp: new Date().toISOString(), referenceId: request.id, recovery: 'Check the endpoint and try again.' } }));
  app.setErrorHandler((error, request, reply) => {
    request.log.error({ err: error, referenceId: request.id }, 'Request failed');
    const limited = typeof error === 'object' && error !== null && 'statusCode' in error && error.statusCode === 429;
    reply.code(limited ? 429 : 500).send({ error: { code: limited ? 'RATE_LIMITED' : 'INTERNAL_ERROR', message: limited ? 'Too many requests.' : 'The request could not be completed.', operation: request.method + ' ' + (request.routeOptions.url ?? 'unknown'), timestamp: new Date().toISOString(), referenceId: request.id, recovery: limited ? 'Wait before retrying.' : 'Try again and contact support with the reference ID if the problem persists.' } });
  });
  return app;
}
