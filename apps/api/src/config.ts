import { z } from 'zod';
import { DEFAULT_MAINNET_RPC } from './solana/network.js';
import { validateReleaseControls } from './release/controls.js';

const serviceUrl = (protocols: string[]) => z.string().refine(value => {
  try { const url = new URL(value); return protocols.includes(url.protocol) && Boolean(url.hostname); } catch { return false; }
}, 'Invalid service URL');

const schema = z.object({
  SOLANA_CLUSTER: z.literal('mainnet-beta').default('mainnet-beta'),
  SOLANA_RPC_URL: serviceUrl(['https:']).default(DEFAULT_MAINNET_RPC),
  SOLANA_WS_URL: serviceUrl(['wss:']).optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: serviceUrl(['postgres:', 'postgresql:']).optional(),
  REDIS_URL: serviceUrl(['redis:', 'rediss:']).optional(),
});

// Only Mainnet is accepted. Cluster identity is verified against RPC before reads.
export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  validateReleaseControls(env);
  return schema.parse(env);
}
