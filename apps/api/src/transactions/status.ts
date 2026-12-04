import { signature } from '@solana/kit';
import { createMainnetRpc, verifyMainnet } from '../solana/network.js';

export type TransactionObservation = {
  status: 'UNKNOWN' | 'PROCESSED' | 'CONFIRMED' | 'FINALIZED' | 'FAILED';
  slot: string | null;
  commitment: 'processed' | 'confirmed' | 'finalized' | null;
};
export type TransactionReader = (value: string) => Promise<TransactionObservation>;
export function validateSignature(value: string) { return signature(value); }

export function createTransactionReader(rpcUrl: string): TransactionReader {
  const rpc = createMainnetRpc(rpcUrl);
  return async (value) => {
    const parsed = signature(value);
    const abortSignal = AbortSignal.timeout(10_000);
    await verifyMainnet(rpc, abortSignal);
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
