import { address } from '@solana/kit';
import { createMainnetRpc, verifyMainnet } from '../solana/network.js';

export type BalanceReader = (publicKey: string) => Promise<{ lamports: string; slot: string }>;
export function validateAddress(input: string) { return address(input); }

export function createBalanceReader(rpcUrl: string): BalanceReader {
  const rpc = createMainnetRpc(rpcUrl);
  return async (publicKey) => {
    const signal = AbortSignal.timeout(10_000);
    await verifyMainnet(rpc, signal);
    const result = await rpc.getBalance(address(publicKey), { commitment: 'finalized' }).send({ abortSignal: signal });
    return { lamports: result.value.toString(), slot: result.context.slot.toString() };
  };
}
