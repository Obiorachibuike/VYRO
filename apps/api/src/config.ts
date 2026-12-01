import { z } from 'zod';

const schema = z.object({
  SOLANA_CLUSTER: z.literal('devnet').default('devnet'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('0.0.0.0'),
});

// Fail closed: mainnet is not a supported configuration in this release.
export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  return schema.parse(env);
}
