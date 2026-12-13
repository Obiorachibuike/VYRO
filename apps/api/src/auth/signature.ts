import { address, getAddressEncoder, getBase58Decoder } from '@solana/kit';

/**
 * Ed25519 verification via Node's WebCrypto.
 *
 * A connected wallet address is never proof of ownership: the client must
 * return a signature over the exact challenge text and it is verified here
 * against the wallet's public key before any session is created.
 */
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
  try {
    const binary = Buffer.from(input.signatureBase64, 'base64');
    if (binary.byteLength !== 64) return false;
    signatureBytes = new Uint8Array(new Uint8Array(binary));
  } catch {
    return false;
  }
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
