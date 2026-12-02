import { address, createSolanaRpc } from '@solana/kit';

// This endpoint is deliberately fixed: accepting arbitrary RPCs could silently switch networks.
const rpc = createSolanaRpc('https://api.devnet.solana.com');
const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1';
export type BalanceReader = (publicKey: string) => Promise<{ lamports: string; slot: string }>;
export function validateAddress(input: string) { return address(input); }
export const readDevnetBalance: BalanceReader = async (publicKey) => {
  const signal = AbortSignal.timeout(10_000);
  const genesis = await rpc.getGenesisHash().send({ abortSignal: signal });
  if (genesis !== DEVNET_GENESIS) throw new Error('RPC cluster mismatch');
  const result = await rpc.getBalance(address(publicKey), { commitment: 'finalized' }).send({ abortSignal: signal });
  return { lamports: result.value.toString(), slot: result.context.slot.toString() };
};
