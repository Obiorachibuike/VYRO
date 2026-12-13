import { z } from 'zod';
import { DEFAULT_MAINNET_RPC } from './solana/network.js';
import { validateReleaseControls } from './release/controls.js';
import { NATIVE_SOL_MINT } from './solana/constants.js';

const serviceUrl = (protocols: string[]) => z.string().refine(value => {
  try { const url = new URL(value); return protocols.includes(url.protocol) && Boolean(url.hostname); } catch { return false; }
}, 'Invalid service URL');

const httpsUrl = serviceUrl(['https:']);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SOLANA_CLUSTER: z.literal('mainnet-beta').default('mainnet-beta'),
  SOLANA_RPC_URL: httpsUrl.default(DEFAULT_MAINNET_RPC),
  SOLANA_WS_URL: serviceUrl(['wss:']).optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: serviceUrl(['postgres:', 'postgresql:']).optional(),
  REDIS_URL: serviceUrl(['redis:', 'rediss:']).optional(),
  /** Base URL of the web app, used for CORS allow-listing in split deployments. */
  PUBLIC_WEB_ORIGIN: httpsUrl.optional(),
  /** Optional allow-list of additional browser origins, comma separated. */
  CORS_ALLOWED_ORIGINS: z.string().optional(),
  /** HMAC key for session cookies. Required for wallet sign-in; never exposed to browsers. */
  AUTH_SESSION_SECRET: z.string().min(32).optional(),
  AUTH_SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  AUTH_CHALLENGE_TTL_SECONDS: z.coerce.number().int().min(30).max(600).default(120),
  /** Jupiter API base. The keyless gateway is the public default; operators may override. */
  JUPITER_API_URL: httpsUrl.default('https://lite-api.jup.ag/swap/v1'),
  JUPITER_API_KEY: z.string().optional(),
  JUPITER_QUOTE_TTL_SECONDS: z.coerce.number().int().min(2).max(60).default(15),
  MAX_PRICE_IMPACT_PCT: z.coerce.number().min(0).max(100).default(5),
  DEXSCREENER_API_URL: httpsUrl.default('https://api.dexscreener.com'),
  MARKET_DATA_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(8000),
  /** Cache TTLs in seconds for market reads. */
  MARKET_CACHE_TTL_SECONDS: z.coerce.number().int().min(1).max(300).default(30),
  /** RPC slot lag above which balances are labelled stale. */
  RPC_MAX_SLOT_LAG: z.coerce.number().int().min(10).max(100_000).default(512),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Address of the SOL pseudo-mint used by Jupiter routing. */
  NATIVE_SOL_MINT: z.string().default(NATIVE_SOL_MINT),
});

export type Config = z.infer<typeof schema>;

export class ConfigError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid environment configuration: ${issues.join('; ')}`);
    this.name = 'ConfigError';
  }
}

// Only Mainnet is accepted. Cluster identity is verified against RPC before reads.
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  validateReleaseControls(env);
  const result = schema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(result.error.issues.map(issue => `${issue.path.join('.') || 'env'}: ${issue.message}`));
  }
  return result.data;
}

export function allowedOrigins(config: Config): string[] {
  const origins = new Set<string>();
  if (config.PUBLIC_WEB_ORIGIN) origins.add(new URL(config.PUBLIC_WEB_ORIGIN).origin);
  for (const value of (config.CORS_ALLOWED_ORIGINS ?? '').split(',')) {
    const trimmed = value.trim();
    if (!trimmed) continue;
    try { origins.add(new URL(trimmed).origin); } catch { /* ignore malformed entries */ }
  }
  return [...origins];
}
