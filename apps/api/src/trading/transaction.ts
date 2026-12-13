import { createHash } from 'node:crypto';
import {
  getBase58Decoder, getCompiledTransactionMessageDecoder, getTransactionDecoder, decompileTransactionMessage,
} from '@solana/kit';

export type DecodedTransaction = {
  /** Fee payer as base58. Must match the authenticated wallet. */
  feePayer: string;
  /** Base58 blockhash and expiry used for reconciliation, never for blind retries. */
  blockhash: string | null;
  /** Always null: blockhash expiry is not encoded in the message. */
  lastValidBlockHeight: null;
  instructions: { program: string; accountKeys: string[]; dataLength: number }[];
  /** sha256 over the raw message bytes: detects any modification before submission. */
  fingerprint: string;
  messageBytes: number;
  version: 'legacy' | 0;
  /** Signature-verifying keys in message order (index 0 is the fee payer). */
  signerKeys: string[];
};

type IxLike = {
  programAddress?: unknown;
  accounts?: readonly { address: unknown }[];
  data?: unknown;
};

export class TransactionDecodeError extends Error {
  constructor(readonly reason: string) {
    super(`Transaction could not be decoded: ${reason}`);
    this.name = 'TransactionDecodeError';
  }
}

/**
 * Decodes an unsigned prepared transaction (signature slots zero-filled by the
 * provider) and extracts exactly what the review UI shows and what the
 * submission guard must re-check.
 */
export function decodePreparedTransaction(base64: string): DecodedTransaction {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(Buffer.from(base64, 'base64'));
  } catch {
    throw new TransactionDecodeError('not_base64');
  }
  if (bytes.byteLength === 0) throw new TransactionDecodeError('empty');
  if (bytes.byteLength > 1232) throw new TransactionDecodeError('exceeds_packet_size');

  let decoded;
  try {
    decoded = getTransactionDecoder().decode(bytes);
  } catch {
    throw new TransactionDecodeError('malformed_transaction');
  }

  const messageBytes = new Uint8Array(decoded.messageBytes as unknown as Uint8Array);
  const fingerprint = createHash('sha256').update(messageBytes).digest('hex');

  let compiled;
  try {
    compiled = getCompiledTransactionMessageDecoder().decode(messageBytes);
  } catch {
    throw new TransactionDecodeError('malformed_message');
  }

  let decompiled;
  try {
    decompiled = decompileTransactionMessage(compiled);
  } catch {
    throw new TransactionDecodeError('unresolvable_accounts');
  }

  const feePayer = String(decompiled.feePayer?.address ?? '');
  if (!feePayer) throw new TransactionDecodeError('missing_fee_payer');
  const lifetime = decompiled.lifetimeConstraint;
  const blockhash = 'blockhash' in lifetime ? String(lifetime.blockhash) : null;
  // Only the blockhash is serialised on the wire. A provider-supplied
  // lastValidBlockHeight is advisory and never trusted as on-chain truth.
  const lastValidBlockHeight = null;

  const instructions = (decompiled.instructions as readonly IxLike[]).map(instruction => ({
    program: String(instruction.programAddress ?? 'unknown'),
    accountKeys: (instruction.accounts ?? []).map(account => String(account.address)),
    dataLength: instruction.data ? (instruction.data as Uint8Array).byteLength : 0,
  }));

  return {
    feePayer,
    blockhash,
    lastValidBlockHeight,
    instructions,
    fingerprint,
    messageBytes: messageBytes.byteLength,
    version: compiled.version === 0 ? 0 : 'legacy',
    signerKeys: extractSignerKeys(compiled as unknown as CompiledLike),
  };
}

type CompiledLike = {
  header?: { numSignerAccounts: number | bigint };
  staticAccounts?: readonly unknown[];
};

function extractSignerKeys(compiled: CompiledLike): string[] {
  const header = compiled.header;
  if (!header || !compiled.staticAccounts) return [];
  const count = Number(header.numSignerAccounts);
  return compiled.staticAccounts.slice(0, count).map(key => String(key));
}

/** Decodes a fully signed wire transaction and returns the fee-payer signature. */
export function readSignedTransaction(base64: string): { signature: string; feePayer: string; fingerprint: string; bytes: Uint8Array } {
  const bytes = new Uint8Array(Buffer.from(base64, 'base64'));
  if (bytes.byteLength === 0 || bytes.byteLength > 1232) throw new TransactionDecodeError('exceeds_packet_size');
  let decoded;
  try {
    decoded = getTransactionDecoder().decode(bytes);
  } catch {
    throw new TransactionDecodeError('malformed_transaction');
  }
  const messageBytes = new Uint8Array(decoded.messageBytes as unknown as Uint8Array);
  const compiled = getCompiledTransactionMessageDecoder().decode(messageBytes);
  const feePayer = String(compiled.staticAccounts?.[0] ?? '');
  const signatures = decoded.signatures as unknown as Record<string, Uint8Array | undefined>;
  const signatureBytes = signatures?.[feePayer];
  if (!signatureBytes || signatureBytes.byteLength !== 64) throw new TransactionDecodeError('missing_fee_payer_signature');
  return {
    signature: String(getBase58Decoder().decode(new Uint8Array(signatureBytes))),
    feePayer,
    fingerprint: createHash('sha256').update(messageBytes).digest('hex'),
    bytes,
  };
}
