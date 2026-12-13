import { address, getAddressEncoder, getBase58Decoder } from '@solana/kit';

/**
 * Ed25519 verification via Node's WebCrypto.
 *
 * A connected wallet address is never proof of ownership: the client must
 * return a signature over the exact challenge text and it is verified here
 * against the wallet's public key before any session is created.
 *
 * Two guard rails sit in front of the cryptographic check, because the
 * underlying implementation is not sufficient on its own:
 *
 *  1. **Degenerate public keys are rejected.** The 32-byte all-zero key (the
 *     base58 `111…1` "system program" address) is not a valid Ed25519 public
 *     key. Node 22's WebCrypto implementation *intermittently* accepts any
 *     all-zero 64-byte signature against it — measured at roughly 1 in 4
 *     messages on v22.22.3. Without this check, anyone can claim the `111…1`
 *     address and be issued a session. This was caught by a flaky integration
 *     test; it is a real authentication bypass, not a test artifact.
 *  2. **Degenerate signatures are rejected.** An all-zero signature is never a
 *     valid signature for any message under any key. Rejecting it up front
 *     removes reliance on the implementation's behaviour for that case.
 */
const ZERO_PUBLIC_KEY = new Uint8Array(32);
const ZERO_SIGNATURE = new Uint8Array(64);

function isDegenerate(bytes: Uint8Array): boolean {
  for (const byte of bytes) if (byte !== 0) return false;
  return true;
}

export async function verifyWalletSignature(input: {
  wallet: string;
  message: string;
  signatureBase64: string;
  subtle?: SubtleCrypto;
}): Promise<boolean> {
  const subtle = input.subtle ?? globalThis.crypto?.subtle;
  if (!subtle) throw new Error('SubtleCrypto unavailable');
  let publicKeyBytes: Uint8Array<ArrayBuffer>;
  let signatureBytes: Uint8Array<ArrayBuffer>;
  try {
    const payer = address(input.wallet);
    publicKeyBytes = new Uint8Array(new Uint8Array(getAddressEncoder().encode(payer)));
  } catch {
    return false;
  }
  // Guard 1: no valid Solana wallet uses the all-zero key, and Ed25519 has no
  // valid public key of all zeros.
  if (publicKeyBytes.byteLength !== ZERO_PUBLIC_KEY.byteLength || isDegenerate(publicKeyBytes)) return false;
  try {
    const binary = Buffer.from(input.signatureBase64, 'base64');
    if (binary.byteLength !== 64) return false;
    signatureBytes = new Uint8Array(new Uint8Array(binary));
  } catch {
    return false;
  }
  // Guard 2: an all-zero signature can never validate.
  if (isDegenerate(signatureBytes)) return false;
  try {
    const key = await subtle.importKey('raw', publicKeyBytes, 'Ed25519', false, ['verify']);
    const message = new Uint8Array(new TextEncoder().encode(input.message));
    const valid = await subtle.verify('Ed25519', key, signatureBytes, message);
    return valid === true;
  } catch {
    return false;
  }
}

/** Decodes base64 signature bytes and returns their base58 form for audit trails. */
export function signatureToBase58(signatureBase64: string): string {
  const bytes = new Uint8Array(Buffer.from(signatureBase64, 'base64'));
  return String(getBase58Decoder().decode(bytes));
}
