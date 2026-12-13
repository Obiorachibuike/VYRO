import { createSolanaRpc } from '@solana/kit';

export const MAINNET_CLUSTER = 'mainnet-beta' as const;
export const MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
export const DEFAULT_MAINNET_RPC = 'https://api.mainnet-beta.solana.com';

export class GenesisMismatchError extends Error {
  constructor() {
    super('RPC cluster mismatch');
    this.name = 'GenesisMismatchError';
  }
}

export function createMainnetRpc(url: string) { return createSolanaRpc(url); }

/**
 * Verifies the endpoint's genesis hash before any sensitive read or write.
 *
 * There is deliberately no fallback: an endpoint that is not Mainnet Beta is a
 * hard failure, not a reason to try another cluster.
 */
export async function verifyMainnet(rpc: ReturnType<typeof createMainnetRpc>, signal: AbortSignal) {
  const genesis = await rpc.getGenesisHash().send({ abortSignal: signal });
  if (genesis !== MAINNET_GENESIS) throw new GenesisMismatchError();
  return genesis;
}

/** Same check, usable before constructing expensive RPC clients. */
export async function verifyMainnetUrl(url: string, timeoutMs = 8000): Promise<void> {
  await verifyMainnet(createMainnetRpc(url), AbortSignal.timeout(timeoutMs));
}
