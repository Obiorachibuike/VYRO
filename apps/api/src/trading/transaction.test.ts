import { describe, expect, it } from 'vitest';
import {
  address, appendTransactionMessageInstruction, compileTransaction, createTransactionMessage,
  getBase64EncodedWireTransaction, setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash,
} from '@solana/kit';
import { decodePreparedTransaction, readSignedTransaction, TransactionDecodeError } from './transaction.js';

const feePayer = address('4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T');
const BLOCKHASH = 'EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N';

function buildUnsigned(options: { signers?: string[] } = {}) {
  const message = appendTransactionMessageInstruction(
    {
      programAddress: address('ComputeBudget111111111111111111111111111111'),
      data: new Uint8Array([1, 2, 3, 4]),
      accounts: [feePayer, address('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')].map((key, index) => ({ address: key, role: index === 0 ? 3 as const : 1 as const })),
    },
    setTransactionMessageLifetimeUsingBlockhash(
      { blockhash: BLOCKHASH as never, lastValidBlockHeight: 300n },
      setTransactionMessageFeePayer(feePayer, createTransactionMessage({ version: 0 })),
    ),
  );
  const compiled = compileTransaction(message);
  const signers = options.signers ?? [String(feePayer)];
  const signatures = Object.fromEntries(signers.map(key => [key, new Uint8Array(64)]));
  return { base64: getBase64EncodedWireTransaction({ ...compiled, signatures } as never), compiled, message };
}

describe('prepared transaction inspection', () => {
  it('extracts fee payer, lifetime, signers and the transaction fingerprint', () => {
    const { base64 } = buildUnsigned();
    const decoded = decodePreparedTransaction(base64);
    expect(decoded.feePayer).toBe(String(feePayer));
    expect(decoded.signerKeys).toEqual([String(feePayer)]);
    expect(decoded.blockhash).toBe(BLOCKHASH);
    expect(decoded.lastValidBlockHeight).toBeNull();
    expect(decoded.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(decoded.instructions).toHaveLength(1);
    expect(decoded.instructions[0].program).toBe('ComputeBudget111111111111111111111111111111');
    expect(decoded.instructions[0].dataLength).toBe(4);
    expect(decoded.instructions[0].accountKeys).toContain('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
  });

  it('produces a different fingerprint when the message changes', () => {
    const first = decodePreparedTransaction(buildUnsigned().base64);
    const second = decodePreparedTransaction(buildUnsigned({ signers: [String(feePayer)] }).base64);
    // Same message => same fingerprint, regardless of signature slot contents.
    expect(first.fingerprint).toBe(second.fingerprint);

    const different = appendTransactionMessageInstruction(
      { programAddress: address('ComputeBudget111111111111111111111111111111'), data: new Uint8Array([9]) },
      setTransactionMessageLifetimeUsingBlockhash({ blockhash: BLOCKHASH as never, lastValidBlockHeight: 300n }, setTransactionMessageFeePayer(feePayer, createTransactionMessage({ version: 0 }))),
    );
    const compiled = compileTransaction(different);
    const wire = getBase64EncodedWireTransaction({ ...compiled, signatures: { [String(feePayer)]: new Uint8Array(64) } } as never);
    expect(decodePreparedTransaction(wire).fingerprint).not.toBe(first.fingerprint);
  });

  it('reports exactly the signer keys declared by the message header', () => {
    const decoded = decodePreparedTransaction(buildUnsigned().base64);
    // A message with one signer account must advertise exactly that signer.
    expect(decoded.signerKeys).toEqual([String(feePayer)]);
  });

  it('rejects malformed, oversized and non-base64 payloads', () => {
    expect(() => decodePreparedTransaction('')).toThrow(TransactionDecodeError);
    expect(() => decodePreparedTransaction(Buffer.alloc(2000).toString('base64'))).toThrow(TransactionDecodeError);
    expect(() => decodePreparedTransaction(Buffer.from('garbage').toString('base64'))).toThrow(TransactionDecodeError);
  });

  it('requires a fee payer signature when reading a "signed" transaction', () => {
    const { base64 } = buildUnsigned();
    expect(() => readSignedTransaction(base64)).toThrow(/missing_fee_payer_signature/);
  });

  it('returns the base58 fee-payer signature and message fingerprint for signed bytes', () => {
    const { base64, compiled } = buildUnsigned();
    const signatureBytes = new Uint8Array(64).fill(11);
    const signed = getBase64EncodedWireTransaction({ ...compiled, signatures: { [String(feePayer)]: signatureBytes } } as never);
    const result = readSignedTransaction(signed);
    expect(result.feePayer).toBe(String(feePayer));
    expect(result.signature.length).toBeGreaterThanOrEqual(64);
    expect(result.fingerprint).toBe(decodePreparedTransaction(base64).fingerprint);
  });
});
