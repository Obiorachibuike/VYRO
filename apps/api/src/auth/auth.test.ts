import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createChallenge, buildChallengeMessage, nonceFromMessage, challengeRequest, verifyRequest } from './challenge.js';
import { verifyWalletSignature } from './signature.js';
import { createSessionSigner, hashSessionToken, parseCookieHeader } from './session.js';
import { createAuthService, type AuthStore } from './service.js';
import { makeWallet, signMessage } from '../test/helpers.js';
import { TEST_WALLET_ADDRESS } from '../solana/constants.js';

const wallet = TEST_WALLET_ADDRESS;

/** Per-run signing key: no literal secret-shaped value belongs in source. */
function testSigningKey(): string {
  return randomBytes(32).toString('hex');
}

describe('sign-in challenges', () => {
  it('renders a deterministic SIWS-style message', () => {
    const message = buildChallengeMessage({ wallet, nonce: 'abc12345', issuedAt: '2026-01-01T00:00:00.000Z', expiresAt: '2026-01-01T00:02:00.000Z' });
    expect(message).toContain(wallet);
    expect(message).toContain('Chain: solana:mainnet');
    expect(message).toContain('Nonce: abc12345');
    expect(nonceFromMessage(message)).toBe('abc12345');
    expect(message).toContain('not a transaction');
  });

  it('expires challenges and rejects malformed wallets', () => {
    const challenge = createChallenge({ wallet, expirySeconds: 60 }, new Date('2026-01-01T00:00:00.000Z'));
    expect(challenge.expiresAt).toBe('2026-01-01T00:01:00.000Z');
    expect(challengeRequest.safeParse({ wallet: 'not-a-wallet' }).success).toBe(false);
    expect(verifyRequest.safeParse({ wallet, signature: 'abc', nonce: 'n' }).success).toBe(false);
  });
});

describe('wallet signature verification', () => {
  it('accepts a genuine signature over the exact challenge text', async () => {
    const { wallet: address, privateKey } = makeWallet();
    const challenge = createChallenge({ wallet: address });
    const signature = await signMessage(privateKey, challenge.message);
    await expect(verifyWalletSignature({ wallet: address, message: challenge.message, signatureBase64: signature })).resolves.toBe(true);
  });

  it('rejects a signature over different text', async () => {
    const { wallet: address, privateKey } = makeWallet();
    const signature = await signMessage(privateKey, 'different message');
    await expect(verifyWalletSignature({ wallet: address, message: 'expected message', signatureBase64: signature })).resolves.toBe(false);
  });

  it('rejects a signature from a different key', async () => {
    const victim = makeWallet();
    const attacker = makeWallet();
    const message = 'sign in';
    const signature = await signMessage(attacker.privateKey, message);
    await expect(verifyWalletSignature({ wallet: victim.wallet, message, signatureBase64: signature })).resolves.toBe(false);
  });

  it('rejects structurally invalid signatures without throwing', async () => {
    const { wallet: address } = makeWallet();
    await expect(verifyWalletSignature({ wallet: address, message: 'x', signatureBase64: 'not-base64-at-all' })).resolves.toBe(false);
    await expect(verifyWalletSignature({ wallet: address, message: 'x', signatureBase64: Buffer.alloc(32).toString('base64') })).resolves.toBe(false);
    await expect(verifyWalletSignature({ wallet: 'not-an-address', message: 'x', signatureBase64: Buffer.alloc(64).toString('base64') })).resolves.toBe(false);
  });

  /**
   * Regression test for a real authentication bypass.
   *
   * Node 22's WebCrypto intermittently accepts an all-zero Ed25519 signature
   * against the all-zero public key (the base58 `111…1` address). That key is
   * not a valid Ed25519 key, so the check must reject it before reaching
   * WebCrypto. The bypass reproduced roughly 1 in 4 messages, so this asserts
   * over many messages rather than one.
   */
  it('never accepts a degenerate key or signature', async () => {
    const zeroSignature = Buffer.alloc(64).toString('base64');
    for (let index = 0; index < 60; index += 1) {
      const wallet = '11111111111111111111111111111111';
      const message = `challenge-${index}`;
      await expect(verifyWalletSignature({ wallet, message, signatureBase64: zeroSignature })).resolves.toBe(false);
    }
    // A real wallet must also reject a zero signature (Ed25519 requires s≠0).
    const { wallet: realWallet } = makeWallet();
    for (let index = 0; index < 10; index += 1) {
      await expect(verifyWalletSignature({ wallet: realWallet, message: `m-${index}`, signatureBase64: zeroSignature })).resolves.toBe(false);
    }
  });
});

describe('sessions', () => {
  const signer = createSessionSigner('test-secret-test-secret-test-secret', 24);

  it('signs and verifies a session token', async () => {
    const token = await signer.sign({ userId: 'u1', wallet, sessionId: 's1' });
    await expect(signer.verify(token.token)).resolves.toEqual({ userId: 'u1', wallet, sessionId: 's1' });
    expect(token.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('rejects tampered and foreign tokens', async () => {
    const token = await signer.sign({ userId: 'u1', wallet, sessionId: 's1' });
    await expect(signer.verify(token.token + 'x')).resolves.toBeNull();
    const otherSigner = createSessionSigner('another-secret-another-secret-123', 24);
    await expect(otherSigner.verify(token.token)).resolves.toBeNull();
  });

  it('stores only hashed tokens and parses cookies safely', () => {
    expect(hashSessionToken('abc')).toHaveLength(64);
    expect(hashSessionToken('abc')).not.toBe('abc');
    expect(parseCookieHeader('a=1; vyro_session=token-value; b=2', 'vyro_session')).toBe('token-value');
    expect(parseCookieHeader('vyro_session=%E0%A4%A', 'vyro_session')).toBeNull();
    expect(parseCookieHeader(undefined, 'vyro_session')).toBeNull();
  });
});

function memoryStore() {
  const challenges = new Map<string, { id: string; wallet: string; message: string; expiresAt: Date; used: boolean }>();
  const sessions = new Map<string, { userId: string; wallet: string; expiresAt: Date; revoked: boolean }>();
  let n = 0;
  const store: AuthStore & { challenges: typeof challenges; sessions: typeof sessions } = {
    challenges,
    sessions,
    async createChallenge(walletAddress, ttlSeconds) {
      const challenge = createChallenge({ wallet: walletAddress, expirySeconds: ttlSeconds });
      challenges.set(challenge.nonce, { id: `c${++n}`, wallet: walletAddress, message: challenge.message, expiresAt: new Date(challenge.expiresAt), used: false });
      return challenge;
    },
    async consumeChallenge(walletAddress, nonce) {
      const entry = challenges.get(nonce);
      if (!entry || entry.wallet !== walletAddress || entry.used || entry.expiresAt.getTime() < Date.now()) return null;
      entry.used = true;
      return { id: entry.id, message: entry.message, expiresAt: entry.expiresAt };
    },
    verifySignature(walletAddress, message, signatureBase64) {
      return verifyWalletSignature({ wallet: walletAddress, message, signatureBase64 });
    },
    async upsertUserForWallet() { return { userId: 'user-1' }; },
    async createSession(input) {
      const id = `s${++n}`;
      sessions.set(id, { userId: input.userId, wallet: input.wallet, expiresAt: input.expiresAt, revoked: false });
      return id;
    },
    async bindSessionToken(sessionId) { void sessionId; },
    async lookupSession(tokenHash) {
      void tokenHash;
      for (const [id, value] of sessions) {
        if (!value.revoked && value.expiresAt.getTime() > Date.now()) return { userId: value.userId, wallet: value.wallet, sessionId: id, expiresAt: value.expiresAt };
      }
      return null;
    },
    async touchSession() {},
    async revokeSession(sessionId) { const s = sessions.get(sessionId); if (s) s.revoked = true; },
  };
  return store;
}

describe('auth service', () => {
  it('completes challenge → signature → session once and refuses replay', async () => {
    const store = memoryStore();
    const { wallet: address, privateKey } = makeWallet();
    const service = createAuthService({ store, signer: createSessionSigner(testSigningKey(), 1), challengeTtlSeconds: 120, sessionTtlHours: 1 });

    const challenge = await service.start(address);
    const signature = await signMessage(privateKey, challenge.message);
    const completed = await service.complete({ wallet: address, nonce: challenge.nonce, signature });
    expect(completed.wallet).toBe(address);
    expect(completed.token).toBeTruthy();

    // Replay of the same nonce must fail.
    await expect(service.complete({ wallet: address, nonce: challenge.nonce, signature }))
      .rejects.toMatchObject({ code: 'AUTH_CHALLENGE_NOT_FOUND' });
  });

  it('rejects a signature over a different challenge', async () => {
    const store = memoryStore();
    const { wallet: address, privateKey } = makeWallet();
    const service = createAuthService({ store, signer: createSessionSigner(testSigningKey(), 1), challengeTtlSeconds: 120, sessionTtlHours: 1 });
    const challenge = await service.start(address);
    const signature = await signMessage(privateKey, 'attacker controlled text');
    await expect(service.complete({ wallet: address, nonce: challenge.nonce, signature }))
      .rejects.toMatchObject({ code: 'AUTH_SIGNATURE_INVALID' });
  });

  it('rejects expired challenges', async () => {
    const store = memoryStore();
    const { wallet: address, privateKey } = makeWallet();
    const service = createAuthService({ store, signer: createSessionSigner(testSigningKey(), 1), challengeTtlSeconds: 120, sessionTtlHours: 1, now: () => new Date(Date.now() + 10 * 60 * 1000) });
    const challenge = await service.start(address);
    const signature = await signMessage(privateKey, challenge.message);
    await expect(service.complete({ wallet: address, nonce: challenge.nonce, signature }))
      .rejects.toMatchObject({ code: 'AUTH_CHALLENGE_EXPIRED' });
  });
});
