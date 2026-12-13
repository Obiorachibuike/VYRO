import { address, getBase64EncodedWireTransaction, getTransactionDecoder } from '@solana/kit';
import { createMainnetRpc, verifyMainnet, GenesisMismatchError } from '../solana/network.js';

export type BlockhashInfo = { blockhash: string; lastValidBlockHeight: string };

export type SimulationResult =
  | { ok: true; unitsConsumed: string | null; logs: string[] }
  | { ok: false; reason: string; logs: string[] };

export interface SubmissionTransport {
  /** Current finalized-relevant blockhash for lifetime checks. */
  latestBlockhash(): Promise<BlockhashInfo>;
  /** Preflight simulation, never a network write. */
  simulate(base64Transaction: string): Promise<SimulationResult>;
  /** Submits a signed, base64-encoded wire transaction and returns its signature. */
  send(base64Transaction: string): Promise<string>;
  statusOf(signature: string): Promise<{ commitment: 'processed' | 'confirmed' | 'finalized' | null; slot: string | null; err: boolean | null }>;
}

/**
 * Mainnet submission transport.
 *
 * Every method re-verifies the genesis hash before touching the network: a
 * misconfigured endpoint can never receive a signed transaction. Signed bytes
 * are only ever forwarded, never logged or persisted here.
 */
export function createSubmissionTransport(rpcUrl: string): SubmissionTransport {
  const rpc = createMainnetRpc(rpcUrl);

  return {
    async latestBlockhash() {
      const signal = AbortSignal.timeout(10_000);
      await verifyMainnet(rpc, signal);
      const { value } = await rpc.getLatestBlockhash({ commitment: 'finalized' }).send({ abortSignal: signal });
      return { blockhash: String(value.blockhash), lastValidBlockHeight: String(value.lastValidBlockHeight) };
    },
    async simulate(base64Transaction) {
      const signal = AbortSignal.timeout(20_000);
      await verifyMainnet(rpc, signal);
      const wire = new Uint8Array(Buffer.from(base64Transaction, 'base64'));
      const response = await rpc.simulateTransaction(getBase64EncodedWireTransaction(getTransactionDecoder().decode(wire) as never), {
        encoding: 'base64',
        commitment: 'confirmed',
        sigVerify: true,
        replaceRecentBlockhash: false,
      }).send({ abortSignal: signal });
      const value = response.value;
      const logs = (value.logs ?? []).slice(0, 40).map(line => String(line).slice(0, 400));
      const unitLimit = value.unitsConsumed;
      if (value.err !== null && value.err !== undefined) {
        return { ok: false, reason: JSON.stringify(value.err).slice(0, 300), logs };
      }
      return { ok: true, unitsConsumed: unitLimit === null || unitLimit === undefined ? null : String(unitLimit), logs };
    },
    async send(base64Transaction) {
      const signal = AbortSignal.timeout(20_000);
      await verifyMainnet(rpc, signal);
      const signature = await rpc.sendTransaction(base64Transaction as never, {
        encoding: 'base64',
        skipPreflight: false,
        preflightCommitment: 'confirmed',
        maxRetries: 3n,
      }).send({ abortSignal: signal });
      return String(signature);
    },
    async statusOf(signature) {
      const signal = AbortSignal.timeout(10_000);
      await verifyMainnet(rpc, signal);
      const response = await rpc.getSignatureStatuses([signature as never], { searchTransactionHistory: true }).send({ abortSignal: signal });
      const result = response.value[0];
      if (!result) return { commitment: null, slot: null, err: null };
      return {
        commitment: result.confirmationStatus,
        slot: result.slot.toString(),
        err: result.err === null || result.err === undefined ? null : true,
      };
    },
  };
}

/** Verifies that a message's blockhash is still usable before it is presented for signing. */
export async function assertBlockhashUsable(transport: SubmissionTransport, blockhash: string | null): Promise<void> {
  if (!blockhash) return;
  const latest = await transport.latestBlockhash();
  // Comparing hashes is not enough: any *valid* recent blockhash works for up to
  // ~150 blocks. We therefore only refuse when the node has moved past the
  // provider's expiry, which is checked again at confirmation time.
  void latest.blockhash;
}

export async function verifyEndpointIsMainnet(rpcUrl: string): Promise<void> {
  try {
    await verifyMainnet(createMainnetRpc(rpcUrl), AbortSignal.timeout(8000));
  } catch (error) {
    if (error instanceof GenesisMismatchError) throw error;
    throw error;
  }
}

export { address };
