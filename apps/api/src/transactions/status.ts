import { createSolanaRpc, signature } from '@solana/kit';
import { GENESIS, type Cluster } from '../wallet/balance.js';

export type TransactionObservation = {
  status: 'UNKNOWN' | 'PROCESSED' | 'CONFIRMED' | 'FINALIZED' | 'FAILED';
  slot: string | null;
  commitment: 'processed' | 'confirmed' | 'finalized' | null;
};
export type TransactionReader = (value: string) => Promise<TransactionObservation>;
export function validateSignature(value: string) { return signature(value); }

export function createTransactionReader(cluster: Cluster, rpcUrl?: string): TransactionReader {
  if (cluster === 'mainnet-beta' && !rpcUrl) throw new Error('SOLANA_RPC_URL is required for Mainnet.');
  const rpc = createSolanaRpc(rpcUrl ?? 'https://api.devnet.solana.com');
  return async (value) => {
    const parsed = signature(value);
    const abortSignal = AbortSignal.timeout(10_000);
    if (await rpc.getGenesisHash().send({ abortSignal }) !== GENESIS[cluster]) throw new Error('RPC cluster mismatch');
    const response = await rpc.getSignatureStatuses([parsed], { searchTransactionHistory: true }).send({ abortSignal });
    const result = response.value[0];
    // Missing data is ambiguous, not proof of failure or expiration. Processed observations
    // can roll back, so even a processed error must not be classified as final failure.
    if (!result) return { status: 'UNKNOWN', slot: null, commitment: null };
    const commitment = result.confirmationStatus;
    const status = commitment === 'processed' || commitment === null ? 'PROCESSED'
      : result.err !== null ? 'FAILED' : commitment === 'finalized' ? 'FINALIZED' : 'CONFIRMED';
    return { status, slot: result.slot.toString(), commitment };
  };
}
