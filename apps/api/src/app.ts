import Fastify, { type FastifyInstance } from 'fastify';
import helmet from '@fastify/helmet';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { randomUUID } from 'node:crypto';
import { AppError, ERROR_CODES, isKnownErrorCode } from './errors.js';
import { allowedOrigins, loadConfig, type Config } from './config.js';
import { validateReleaseControls, capabilityState, type Capability } from './release/controls.js';
import { createMainnetRpc, verifyMainnet, GenesisMismatchError } from './solana/network.js';
import { createTransactionReader, type TransactionReader } from './transactions/status.js';
import { createBalanceReader, validateAddress, type BalanceReader } from './wallet/balance.js';
import { createTokenAccountsReader, type TokenAccountsReader } from './wallet/token-accounts.js';
import { createMintReader, type MintReader } from './wallet/mint.js';
import { createActivityReader, storedTransactionHistory, type ActivityReader } from './wallet/activity.js';
import { createDatabase, type DatabaseHandle } from './db/client.js';
import { createRedis, createCache, type RedisHandle } from './db/redis.js';
import { createHealthService } from './observability/health.js';
import { createAuthStore, createAuthService, type AuthService } from './auth/service.js';
import { parseCookieHeader, SESSION_COOKIE, createSessionSigner } from './auth/session.js';
import { createAuditSink, createNoopAudit } from './audit/events.js';
import { createMarketRegistry } from './market/registry.js';
import { createPortfolioService } from './portfolio/service.js';
import { createTradingService } from './trading/service.js';
import { createSubmissionTransport, type SubmissionTransport } from './trading/submission.js';
import { createJupiterClient } from './trading/jupiter.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerWalletRoutes } from './routes/wallets.js';
import { registerMarketRoutes } from './routes/market.js';
import { registerTradingRoutes } from './routes/trading.js';
import { registerAutomationRoutes } from './routes/automation.js';
import { registerSystemRoutes } from './routes/system.js';
import { registerWatchlistRoutes } from './routes/watchlists.js';

export type AppDependencies = {
  balanceReader?: BalanceReader;
  tokenAccountsReader?: TokenAccountsReader;
  activityReader?: ActivityReader;
  transactionReader?: TransactionReader;
  mintReader?: MintReader;
  database?: DatabaseHandle;
  redis?: RedisHandle;
  auth?: AuthService;
  /** Injected in tests. Real deployments use fetch. */
  fetchImpl?: typeof fetch;
  rpcCheck?: () => Promise<void>;
  submissionTransport?: SubmissionTransport;
  now?: () => Date;
};

export type BuiltApp = {
  app: FastifyInstance;
  config: Config;
};

/**
 * Application assembly.
 *
 * Route registration is split by domain. Every route that touches user state
 * requires a wallet-verified session; trading routes additionally require
 * capability gates. Feature availability is computed once per request from
 * release gates + runtime health, never from client claims.
 */
export async function createApp(env: NodeJS.ProcessEnv = process.env, deps: AppDependencies = {}): Promise<FastifyInstance> {
  const built = await buildApp(env, deps);
  return built.app;
}

export async function buildApp(env: NodeJS.ProcessEnv = process.env, deps: AppDependencies = {}): Promise<BuiltApp> {
  const config = loadConfig(env);
  validateReleaseControls(env);

  const database = deps.database ?? createDatabase(config.DATABASE_URL);
  const redis = deps.redis ?? createRedis(config.REDIS_URL);
  const cache = createCache(redis);
  const audit = database.db ? createAuditSink(database.db) : createNoopAudit();

  const auth: AuthService | null = deps.auth ?? (database.db && config.AUTH_SESSION_SECRET
    ? createAuthService({
      store: createAuthStore(database.db),
      signer: createSessionSigner(config.AUTH_SESSION_SECRET, config.AUTH_SESSION_TTL_HOURS),
      challengeTtlSeconds: config.AUTH_CHALLENGE_TTL_SECONDS,
      sessionTtlHours: config.AUTH_SESSION_TTL_HOURS,
      now: deps.now,
    })
    : null);

  const readBalance = deps.balanceReader ?? createBalanceReader(config.SOLANA_RPC_URL);
  const readTokens = deps.tokenAccountsReader ?? createTokenAccountsReader(config.SOLANA_RPC_URL);
  const readTransaction = deps.transactionReader ?? createTransactionReader(config.SOLANA_RPC_URL);
  const readMint = deps.mintReader ?? createMintReader();
  const readActivity = deps.activityReader ?? createActivityReader(config.SOLANA_RPC_URL);

  const market = createMarketRegistry(config, cache, { fetchImpl: deps.fetchImpl, now: deps.now ? () => deps.now!().getTime() : undefined });
  const portfolio = createPortfolioService({
    db: database.db, cache, config, balance: readBalance, tokenAccounts: readTokens, mintReader: readMint, market,
    now: deps.now,
  });
  const jupiter = createJupiterClient({ baseUrl: config.JUPITER_API_URL, apiKey: config.JUPITER_API_KEY, timeoutMs: config.MARKET_DATA_TIMEOUT_MS, fetchImpl: deps.fetchImpl });
  const submissionTransport = deps.submissionTransport ?? createSubmissionTransport(config.SOLANA_RPC_URL);
  const trading = createTradingService({ db: database.db, cache, jupiter, config, transport: submissionTransport, now: deps.now });

  const capabilityList: Capability[] = ['trading', 'limitOrders', 'sniper', 'copyTrading', 'tokenLaunch', 'amm', 'staking'];
  const health = createHealthService(config, database, redis, {
    rpcCheck: deps.rpcCheck,
    capabilities: () => Object.fromEntries(
      capabilityList.map(capability => [capability, capabilityState(capability, env, { ready: true }).enabled ? 'enabled' : 'disabled']),
    ) as Record<string, 'enabled' | 'disabled'>,
  });

  const knownOrigins = allowedOrigins(config);
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: {
        paths: [
          'req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]',
          'req.url', 'err.stack', 'err.message', 'err.cause',
        ],
        censor: '[redacted]',
      },
    },
    genReqId: () => randomUUID(),
    bodyLimit: 256 * 1024,
    trustProxy: config.NODE_ENV === 'production',
  });

  await app.register(helmet, { contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-site' } });
  await app.register(cookie, { secret: config.AUTH_SESSION_SECRET ? [config.AUTH_SESSION_SECRET] : undefined });

  // CORS: credentials are allowed only for explicitly configured browser origins.
  app.addHook('onRequest', async (request, reply) => {
    const origin = request.headers.origin;
    if (!origin) return;
    if (!knownOrigins.includes(origin)) {
      // Same-origin proxy deployments send no Origin; a foreign origin is denied outright.
      if (origin) {
        reply.header('Vary', 'Origin');
      }
      return;
    }
    reply.header('Access-Control-Allow-Origin', origin);
    reply.header('Vary', 'Origin');
    reply.header('Access-Control-Allow-Credentials', 'true');
    reply.header('Access-Control-Allow-Headers', 'content-type, x-vyro-idempotency-key');
    reply.header('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    if (request.method === 'OPTIONS') {
      reply.code(204).send();
    }
  });

  await app.register(rateLimit, {
    max: 120,
    timeWindow: '1 minute',
    allowList: request => request.url === '/health' || request.url === '/ready',
    keyGenerator: request => {
      // Prefer the authenticated wallet so a shared NAT cannot starve users;
      // fall back to the socket address for anonymous calls.
      return request.authUser?.wallet ?? request.ip;
    },
    errorResponseBuilder: (request, context) => ({
      error: {
        code: 'RATE_LIMITED',
        message: ERROR_CODES.RATE_LIMITED.message,
        operation: `${request.method} ${request.routeOptions?.url ?? request.url.split('?')[0]}`,
        timestamp: new Date().toISOString(),
        referenceId: String(request.id),
        recovery: ERROR_CODES.RATE_LIMITED.recovery,
        retryAfterSeconds: Math.ceil(context.ttl / 1000),
      },
    }),
  });

  // Attach the verified session (if any) to every request before handlers run.
  app.addHook('onRequest', async (request) => {
    if (!auth) return;
    const token = parseCookieHeader(request.headers.cookie, SESSION_COOKIE)
      ?? (typeof request.headers.authorization === 'string' && request.headers.authorization.startsWith('Bearer ')
        ? request.headers.authorization.slice(7).trim()
        : null);
    if (!token) return;
    const claims = await auth.resolve(token).catch(() => null);
    if (claims) request.authUser = claims;
  });

  const context = {
    app, config, env, database, redis, cache, auth, audit, health,
    balance: readBalance, tokenAccounts: readTokens, transaction: readTransaction, mint: readMint,
    market, portfolio, trading,
    signatureList: readActivity,
    transactionHistory: (wallet: string, limit: number) => storedTransactionHistory(database.db, wallet, limit),
    now: deps.now ?? (() => new Date()),
  };
  registerSystemRoutes(context);
  registerAuthRoutes(context);
  registerWalletRoutes(context);
  registerMarketRoutes(context);
  registerTradingRoutes(context);
  registerAutomationRoutes(context);
  registerWatchlistRoutes(context);

  app.addHook('onClose', async () => {
    await Promise.all([database.close(), redis.close()]);
  });

  app.setNotFoundHandler((request, reply) => reply.code(404).send({
    error: {
      code: 'ROUTE_NOT_FOUND',
      message: ERROR_CODES.ROUTE_NOT_FOUND.message,
      operation: `${request.method} ${request.routeOptions?.url ?? request.url.split('?')[0]}`,
      timestamp: new Date().toISOString(),
      referenceId: request.id,
      recovery: ERROR_CODES.ROUTE_NOT_FOUND.recovery,
    },
  }));

  app.setErrorHandler((error: Error & { statusCode?: number; code?: string; validation?: unknown }, request, reply) => {
    if (error instanceof AppError) {
      const definition = ERROR_CODES[error.code];
      request.log.warn({ referenceId: request.id, code: error.code, route: request.routeOptions?.url });
      if (definition.retryAfterSeconds) reply.header('Retry-After', String(definition.retryAfterSeconds));
      return reply.code(definition.status).send({
        error: {
          code: error.code,
          message: definition.message,
          operation: `${request.method} ${request.routeOptions?.url ?? request.url.split('?')[0]}`,
          timestamp: new Date().toISOString(),
          referenceId: request.id,
          recovery: definition.recovery,
          ...(error.details === undefined ? {} : { details: error.details }),
        },
      });
    }
    if (error instanceof GenesisMismatchError) {
      request.log.error({ referenceId: request.id, code: 'MAINNET_GENESIS_MISMATCH' });
      const definition = ERROR_CODES.MAINNET_GENESIS_MISMATCH;
      return reply.code(definition.status).send({
        error: { code: 'MAINNET_GENESIS_MISMATCH', message: definition.message, operation: `${request.method}`, timestamp: new Date().toISOString(), referenceId: request.id, recovery: definition.recovery },
      });
    }
    if (error?.name === 'ZodError') {
      const issues = (error as unknown as { issues?: { path: (string | number)[] }[] }).issues ?? [];
      request.log.warn({ referenceId: request.id, code: 'VALIDATION_FAILED', errorType: 'ZodError' });
      return reply.code(400).send({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'The request payload is invalid.',
          operation: `${request.method} ${request.routeOptions?.url ?? ''}`,
          timestamp: new Date().toISOString(),
          referenceId: request.id,
          recovery: 'Correct the highlighted fields and retry.',
          details: { fields: issues.map(issue => issue.path.join('.')) },
        },
      });
    }
    const statusCode = typeof error.statusCode === 'number' ? error.statusCode : 500;
    if (statusCode === 429) {
      const definition = ERROR_CODES.RATE_LIMITED;
      return reply.code(429).send({ error: { code: 'RATE_LIMITED', message: definition.message, operation: `${request.method}`, timestamp: new Date().toISOString(), referenceId: request.id, recovery: definition.recovery } });
    }
    if (statusCode >= 400 && statusCode < 500) {
      request.log.warn({ referenceId: request.id, code: 'BAD_REQUEST', errorType: error.name, statusCode });
      return reply.code(statusCode).send({
        error: {
          code: 'VALIDATION_FAILED',
          message: error.validation ? 'The request payload is invalid.' : ERROR_CODES.VALIDATION_FAILED.message,
          operation: `${request.method} ${request.routeOptions?.url ?? request.url.split('?')[0]}`,
          timestamp: new Date().toISOString(),
          referenceId: request.id,
          recovery: ERROR_CODES.VALIDATION_FAILED.recovery,
        },
      });
    }
    // Never surface stack traces, SQL or provider details. Correlate by reference id.
    request.log.error({ referenceId: request.id, errorType: error.name, code: isKnownErrorCode(error.code as string) ? error.code : 'INTERNAL_ERROR' });
    const definition = ERROR_CODES.INTERNAL_ERROR;
    return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message: definition.message, operation: `${request.method} ${request.routeOptions?.url ?? ''}`, timestamp: new Date().toISOString(), referenceId: request.id, recovery: definition.recovery } });
  });

  return { app, config };
}

/** Shared per-request context handed to route modules. */
export type AppContext = {
  app: FastifyInstance;
  config: Config;
  env: NodeJS.ProcessEnv;
  database: DatabaseHandle;
  redis: RedisHandle;
  cache: ReturnType<typeof createCache>;
  auth: AuthService | null;
  audit: ReturnType<typeof createNoopAudit> | ReturnType<typeof createAuditSink>;
  health: ReturnType<typeof createHealthService>;
  balance: BalanceReader;
  tokenAccounts: TokenAccountsReader;
  transaction: TransactionReader;
  mint: MintReader;
  market: ReturnType<typeof createMarketRegistry>;
  portfolio: ReturnType<typeof createPortfolioService>;
  trading: ReturnType<typeof createTradingService>;
  signatureList: ActivityReader;
  transactionHistory: (wallet: string, limit: number) => Promise<import('./wallet/activity.js').WalletTransactionRow[]>;
  now: () => Date;
};

export async function verifyMainnetForRequest(config: Config) {
  await verifyMainnet(createMainnetRpc(config.SOLANA_RPC_URL), AbortSignal.timeout(8000));
}

export { validateAddress };
