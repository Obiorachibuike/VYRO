import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { address } from '@solana/kit';

export const SIWS_DOMAIN = 'vyro.app';
export const SIWS_VERSION = '1';

const base58Address = z.string().min(32).max(44).refine(value => {
  try { address(value); return true; } catch { return false; }
}, 'Invalid Solana address');

export type ChallengeInput = {
  wallet: string;
  domain?: string;
  uri?: string;
  nonce?: string;
  issuedAt?: string;
  expirySeconds?: number;
  chain?: string;
  statement?: string;
};

export const challengeRequest = z.object({
  wallet: base58Address,
});

export type Challenge = {
  wallet: string;
  nonce: string;
  message: string;
  issuedAt: string;
  expiresAt: string;
};

export function newNonce(): string {
  return randomBytes(18).toString('base64url');
}

/**
 * Sign-in message compatible with wallet `signMessage` flows (SIWS layout).
 * The exact rendered text is what gets persisted and what signature
 * verification covers, so a signature over any other text must fail.
 */
export function buildChallengeMessage(input: ChallengeInput & { nonce: string; expiresAt: string; issuedAt: string }): string {
  const statement = input.statement ?? 'Sign in to VYRO. This signature proves wallet ownership and authorises a session. It is not a transaction and costs no fees.';
  return [
    `${input.domain ?? SIWS_DOMAIN} wants you to sign in with your Solana account:`,
    input.wallet,
    '',
    statement,
    '',
    `URI: ${input.uri ?? `https://${input.domain ?? SIWS_DOMAIN}`}`,
    `Version: ${SIWS_VERSION}`,
    `Chain: ${input.chain ?? 'solana:mainnet'}`,
    `Nonce: ${input.nonce}`,
    `Issued At: ${input.issuedAt}`,
    `Expiration Time: ${input.expiresAt}`,
  ].join('\n');
}

export function createChallenge(input: ChallengeInput, now = new Date()): Challenge {
  const nonce = input.nonce ?? newNonce();
  const issuedAt = input.issuedAt ?? now.toISOString();
  const expiresAt = new Date(now.getTime() + (input.expirySeconds ?? 120) * 1000).toISOString();
  return {
    wallet: input.wallet,
    nonce,
    issuedAt,
    expiresAt,
    message: buildChallengeMessage({ ...input, nonce, issuedAt, expiresAt }),
  };
}

/** Pulls the nonce out of a previously issued message to guard replay across challenges. */
export function nonceFromMessage(message: string): string | null {
  const match = /^Nonce: (\S+)$/m.exec(message);
  return match ? match[1] : null;
}

export const verifyRequest = z.object({
  wallet: base58Address,
  /** Base64 of the raw 64-byte ed25519 signature produced by the wallet. */
  signature: z.string().min(64).max(200),
  nonce: z.string().min(8).max(128),
});
