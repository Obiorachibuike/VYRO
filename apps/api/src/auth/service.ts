import { and, eq, gt, isNull } from 'drizzle-orm';
import { AppError } from '../errors.js';
import type { Database } from '../db/client.js';
import { authChallenges, authSessions, users, wallets } from '../db/schema.js';
import { createChallenge, type Challenge } from './challenge.js';
import { verifyWalletSignature } from './signature.js';
import { hashSessionToken, type SessionClaims, type SessionSigner } from './session.js';

export type AuthStore = {
  createChallenge(wallet: string, ttlSeconds: number): Promise<Challenge>;
  consumeChallenge(wallet: string, nonce: string): Promise<{ id: string; message: string; expiresAt: Date } | null>;
  verifySignature(wallet: string, message: string, signatureBase64: string): Promise<boolean>;
  upsertUserForWallet(wallet: string): Promise<{ userId: string }>;
  createSession(input: { userId: string; wallet: string; tokenHash: string; challengeId: string; userAgent?: string; expiresAt: Date }): Promise<string>;
  bindSessionToken(sessionId: string, tokenHash: string, expiresAt: Date): Promise<void>;
  lookupSession(tokenHash: string): Promise<(SessionClaims & { expiresAt: Date }) | null>;
  touchSession(sessionId: string): Promise<void>;
  revokeSession(sessionId: string): Promise<void>;
};

/** Drizzle-backed auth store. Challenge consumption is atomic to prevent replay. */
export function createAuthStore(db: Database): AuthStore {
  return {
    async createChallenge(wallet, ttlSeconds) {
      const challenge = createChallenge({ wallet, expirySeconds: ttlSeconds });
      await db.insert(authChallenges).values({
        walletAddress: challenge.wallet,
        nonce: challenge.nonce,
        message: challenge.message,
        expiresAt: new Date(challenge.expiresAt),
      });
      return challenge;
    },
    async consumeChallenge(wallet, nonce) {
      const rows = await db.update(authChallenges)
        .set({ status: 'consumed', consumedAt: new Date() })
        .where(and(
          eq(authChallenges.walletAddress, wallet),
          eq(authChallenges.nonce, nonce),
          eq(authChallenges.status, 'pending'),
          gt(authChallenges.expiresAt, new Date()),
        ))
        .returning({ id: authChallenges.id, message: authChallenges.message, expiresAt: authChallenges.expiresAt });
      const row = rows[0];
      return row ? { id: row.id, message: row.message, expiresAt: row.expiresAt } : null;
    },
    verifySignature(wallet, message, signatureBase64) {
      return verifyWalletSignature({ wallet, message, signatureBase64 });
    },
    async upsertUserForWallet(wallet) {
      const existing = await db.select({ userId: wallets.userId }).from(wallets).where(eq(wallets.address, wallet)).limit(1);
      if (existing[0]?.userId) return { userId: existing[0].userId };

      const createdUser = await db.insert(users).values({ primaryWallet: wallet }).onConflictDoNothing().returning({ id: users.id });
      const userId = createdUser[0]?.id
        ?? (await db.select({ id: users.id }).from(users).where(eq(users.primaryWallet, wallet)).limit(1))[0]?.id;
      if (!userId) throw new AppError('SESSION_CREATION_FAILED');

      await db.insert(wallets).values({ address: wallet, userId }).onConflictDoUpdate({
        target: wallets.address,
        set: { userId, updatedAt: new Date() },
      });
      return { userId };
    },
    async createSession(input) {
      const rows = await db.insert(authSessions).values({
        userId: input.userId,
        walletAddress: input.wallet,
        tokenHash: input.tokenHash,
        challengeId: input.challengeId,
        userAgent: input.userAgent?.slice(0, 255),
        expiresAt: input.expiresAt,
      }).returning({ id: authSessions.id });
      const id = rows[0]?.id;
      if (!id) throw new AppError('SESSION_CREATION_FAILED');
      return id;
    },
    async bindSessionToken(sessionId, tokenHash, expiresAt) {
      await db.update(authSessions).set({ tokenHash, expiresAt }).where(eq(authSessions.id, sessionId));
    },
    async lookupSession(tokenHash) {
      const rows = await db.select({
        id: authSessions.id,
        userId: authSessions.userId,
        wallet: authSessions.walletAddress,
        expiresAt: authSessions.expiresAt,
      }).from(authSessions)
        .where(and(eq(authSessions.tokenHash, tokenHash), isNull(authSessions.revokedAt), gt(authSessions.expiresAt, new Date())))
        .limit(1);
      const row = rows[0];
      if (!row) return null;
      return { sessionId: row.id, userId: row.userId, wallet: row.wallet, expiresAt: row.expiresAt };
    },
    async touchSession(sessionId) {
      await db.update(authSessions).set({ lastSeenAt: new Date() }).where(eq(authSessions.id, sessionId));
    },
    async revokeSession(sessionId) {
      await db.update(authSessions).set({ revokedAt: new Date() }).where(eq(authSessions.id, sessionId));
    },
  };
}

export type AuthServiceOptions = {
  store: AuthStore;
  signer: SessionSigner;
  challengeTtlSeconds: number;
  sessionTtlHours: number;
  now?: () => Date;
};

/**
 * Orchestrates challenge → signature → session.
 *
 * The session row id is generated before signing so the JWT and the persisted
 * row share one identifier, which makes revocation precise and avoids orphan
 * session rows.
 */
export function createAuthService(options: AuthServiceOptions) {
  const now = options.now ?? (() => new Date());
  return {
    async start(wallet: string): Promise<Challenge> {
      return options.store.createChallenge(wallet, options.challengeTtlSeconds);
    },
    async complete(input: { wallet: string; nonce: string; signature: string; userAgent?: string }): Promise<{ token: string; expiresAt: Date; userId: string; wallet: string; sessionId: string }> {
      const challenge = await options.store.consumeChallenge(input.wallet, input.nonce);
      if (!challenge) throw new AppError('AUTH_CHALLENGE_NOT_FOUND');
      if (challenge.expiresAt.getTime() < now().getTime()) throw new AppError('AUTH_CHALLENGE_EXPIRED');
      const valid = await options.store.verifySignature(input.wallet, challenge.message, input.signature);
      if (!valid) throw new AppError('AUTH_SIGNATURE_INVALID');
      const { userId } = await options.store.upsertUserForWallet(input.wallet);
      // Two-phase: persist the row first to obtain its id, then sign a JWT bound
      // to that exact row so revocation can target it precisely.
      const expiresAt = new Date(now().getTime() + options.sessionTtlHours * 3600 * 1000);
      const sessionId = await options.store.createSession({
        userId,
        wallet: input.wallet,
        tokenHash: hashSessionToken(crypto.randomUUID()),
        challengeId: challenge.id,
        userAgent: input.userAgent,
        expiresAt,
      });
      const signed = await options.signer.sign({ userId, wallet: input.wallet, sessionId }, now());
      await options.store.bindSessionToken(sessionId, hashSessionToken(signed.token), signed.expiresAt);
      return { token: signed.token, expiresAt: signed.expiresAt, userId, wallet: input.wallet, sessionId };
    },
    async resolve(token: string): Promise<SessionClaims | null> {
      const claims = await options.signer.verify(token);
      if (!claims) return null;
      const row = await options.store.lookupSession(hashSessionToken(token));
      if (!row) return null;
      void options.store.touchSession(row.sessionId);
      return { userId: row.userId, wallet: row.wallet, sessionId: row.sessionId };
    },
    async revoke(token: string): Promise<void> {
      const claims = await options.signer.verify(token);
      if (!claims) return;
      const row = await options.store.lookupSession(hashSessionToken(token));
      if (row) await options.store.revokeSession(row.sessionId);
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
