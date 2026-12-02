import { z } from 'zod';

const serviceUrl = (protocols: string[]) => z.string().refine(value => {
  try { const url = new URL(value); return protocols.includes(url.protocol) && Boolean(url.hostname); } catch { return false; }
}, 'Invalid service URL');

const schema = z.object({
  SOLANA_CLUSTER: z.literal('devnet').default('devnet'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: serviceUrl(['postgres:', 'postgresql:']).optional(),
  REDIS_URL: serviceUrl(['redis:', 'rediss:']).optional(),
});

// Fail closed: mainnet is not a supported configuration in this release.
export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  return schema.parse(env);
}
