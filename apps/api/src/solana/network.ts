import { createSolanaRpc } from '@solana/kit';

export const MAINNET_CLUSTER = 'mainnet-beta' as const;
export const MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
export const DEFAULT_MAINNET_RPC = 'https://api.mainnet-beta.solana.com';
export function createMainnetRpc(url: string) { return createSolanaRpc(url); }
export async function verifyMainnet(rpc: ReturnType<typeof createMainnetRpc>, signal: AbortSignal) {
  if (await rpc.getGenesisHash().send({ abortSignal: signal }) !== MAINNET_GENESIS) throw new Error('RPC cluster mismatch');
}
