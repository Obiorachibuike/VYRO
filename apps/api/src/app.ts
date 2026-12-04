import Fastify from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { randomUUID } from 'node:crypto';
import { loadConfig } from './config.js';
import { createMainnetRpc, verifyMainnet } from './solana/network.js';
import { createTransactionReader, validateSignature, type TransactionReader } from './transactions/status.js';
import { createReadinessProbe, type ReadinessProbe } from './monitoring/readiness.js';
import { createTokenAccountsReader, type TokenAccountsReader } from './wallet/token-accounts.js';
import { createBalanceReader, validateAddress, type BalanceReader } from './wallet/balance.js';

export async function createApp(env: NodeJS.ProcessEnv = process.env, balanceReader?: BalanceReader, probe?: ReadinessProbe, transactionReader?: TransactionReader, tokenAccountsReader?: TokenAccountsReader) {
  const config = loadConfig(env);
  const readTokens = tokenAccountsReader ?? createTokenAccountsReader(config.SOLANA_RPC_URL);
  const readTransaction = transactionReader ?? createTransactionReader(config.SOLANA_RPC_URL);
  const readBalance = balanceReader ?? createBalanceReader(config.SOLANA_RPC_URL);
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
  app.get('/v1/network', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    try {
      await verifyMainnet(createMainnetRpc(config.SOLANA_RPC_URL), AbortSignal.timeout(10000));
      return { cluster: config.SOLANA_CLUSTER, rpc: 'connected' };
    } catch {
      return reply.code(503).send({ cluster: config.SOLANA_CLUSTER, rpc: 'unavailable', error: { code: 'MAINNET_RPC_UNAVAILABLE', message: 'Mainnet RPC is unavailable or connected to the wrong network.', operation: 'network.verify', timestamp: new Date().toISOString(), referenceId: _request.id, recovery: 'Check the configured Mainnet RPC and retry.' } });
    }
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
      const balance = await readBalance(request.params.address);
      return { address: request.params.address, cluster: config.SOLANA_CLUSTER, commitment: 'finalized', ...balance };
    } catch (error) {
      // RPC exceptions may contain provider URLs and API keys: do not log them.
      request.log.error({ referenceId: request.id, errorType: error instanceof Error ? error.name : 'UnknownError' }, 'RPC balance lookup failed');
      return fail(503, 'MAINNET_RPC_UNAVAILABLE', 'The balance could not be retrieved from the configured network.', 'Retry later; check the RPC service and network configuration.');
    }
  });
  app.get<{ Params: { address: string } }>('/v1/wallets/:address/token-accounts', async (request, reply) => {
    const operation = 'wallet.token_accounts';
    const fail = (status: number, code: string, message: string, recovery: string) => reply.code(status).send({ error: { code, message, operation, timestamp: new Date().toISOString(), referenceId: request.id, recovery } });
    try { validateAddress(request.params.address); } catch { return fail(400, 'WALLET_ADDRESS_INVALID', 'The wallet address is invalid.', 'Enter a valid Solana public address.'); }
    try {
      const snapshot = await readTokens(request.params.address);
      reply.header('Cache-Control', 'no-store');
      return { address: request.params.address, cluster: config.SOLANA_CLUSTER, commitment: 'finalized', ...snapshot };
    } catch (error) {
      request.log.error({ referenceId: request.id, errorType: error instanceof Error ? error.name : 'UnknownError' }, 'Token accounts lookup failed');
      return fail(503, 'MAINNET_RPC_UNAVAILABLE', 'Mainnet token accounts could not be retrieved.', 'Check the Mainnet RPC provider and retry.');
    }
  });
  app.get<{ Params: { signature: string } }>('/v1/transactions/:signature', async (request, reply) => {
    const operation = 'transaction.lookup';
    const fail = (status: number, code: string, message: string, recovery: string) => reply.code(status).send({ error: { code, message, operation, timestamp: new Date().toISOString(), referenceId: request.id, recovery } });
    try { validateSignature(request.params.signature); } catch {
      return fail(400, 'TRANSACTION_SIGNATURE_INVALID', 'The transaction signature is invalid.', 'Provide a valid Solana transaction signature.');
    }
    try {
      const observation = await readTransaction(request.params.signature);
      reply.header('Cache-Control', 'no-store');
      return { signature: request.params.signature, cluster: config.SOLANA_CLUSTER, ...observation };
    } catch (error) {
      request.log.error({ referenceId: request.id, errorType: error instanceof Error ? error.name : 'UnknownError' }, 'Transaction lookup failed');
      return fail(503, 'RPC_CONNECTION_FAILED', 'Transaction status could not be retrieved.', 'Do not resubmit an ambiguous transaction; retry lookup later.');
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
