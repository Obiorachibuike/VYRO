import { z } from 'zod';
import { validateReleaseControls } from './release/controls.js';

const serviceUrl = (protocols: string[]) => z.string().refine(value => {
  try { const url = new URL(value); return protocols.includes(url.protocol) && Boolean(url.hostname); } catch { return false; }
}, 'Invalid service URL');

const schema = z.object({
  SOLANA_CLUSTER: z.enum(['devnet', 'mainnet-beta']).default('devnet'),
  SOLANA_RPC_URL: serviceUrl(['https:']).optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: serviceUrl(['postgres:', 'postgresql:']).optional(),
  REDIS_URL: serviceUrl(['redis:', 'rediss:']).optional(),
});

// No network fallback: Mainnet requires an explicitly provisioned HTTPS RPC.
export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  validateReleaseControls(env);
  if (env.NODE_ENV === 'production' && !env.SOLANA_CLUSTER) throw new Error('SOLANA_CLUSTER must be explicitly set in production.');
  const config = schema.parse(env);
  if (config.SOLANA_CLUSTER === 'mainnet-beta' && !config.SOLANA_RPC_URL) {
    throw new Error('SOLANA_RPC_URL is required for read-only Mainnet balance lookup.');
  }
  return config;
}
