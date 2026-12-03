import { address, createSolanaRpc } from '@solana/kit';

export type Cluster = 'devnet' | 'mainnet-beta';
// Full genesis hashes, not the shortened CAIP-2 network references.
export const GENESIS: Record<Cluster, string> = {
  devnet: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
  'mainnet-beta': '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',
};
export type BalanceReader = (publicKey: string) => Promise<{ lamports: string; slot: string }>;
export function validateAddress(input: string) { return address(input); }

export function createBalanceReader(cluster: Cluster, rpcUrl?: string): BalanceReader {
  if (cluster === 'mainnet-beta' && !rpcUrl) throw new Error('SOLANA_RPC_URL is required for Mainnet.');
  const rpc = createSolanaRpc(rpcUrl ?? 'https://api.devnet.solana.com');
  return async (publicKey) => {
    const signal = AbortSignal.timeout(10_000);
    const genesis = await rpc.getGenesisHash().send({ abortSignal: signal });
    if (genesis !== GENESIS[cluster]) throw new Error('RPC cluster mismatch');
    const result = await rpc.getBalance(address(publicKey), { commitment: 'finalized' }).send({ abortSignal: signal });
    return { lamports: result.value.toString(), slot: result.context.slot.toString() };
  };
}
