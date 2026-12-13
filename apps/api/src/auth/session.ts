import { SignJWT, jwtVerify, type JWTPayload } from 'jose';
import { createHash, randomBytes } from 'node:crypto';

export const SESSION_COOKIE = 'vyro_session';

export type SessionClaims = {
  userId: string;
  wallet: string;
  sessionId: string;
};

export type SessionToken = {
  token: string;
  expiresAt: Date;
};

/**
 * Sessions are stateless JWTs *and* server-tracked rows. The JWT lets a request
 * be authorised without a database round-trip; the row allows revocation and
 * last-seen accounting. The raw token never touches the database, only its
 * SHA-256 hash.
 */
export function createSessionSigner(secret: string, ttlHours: number) {
  const key = new TextEncoder().encode(secret);
  const issuer = 'vyro-api';
  const audience = 'vyro-web';

  return {
    async sign(claims: SessionClaims, now = new Date()): Promise<SessionToken> {
      const expiresAt = new Date(now.getTime() + ttlHours * 3600 * 1000);
      const token = await new SignJWT({ wallet: claims.wallet, sid: claims.sessionId })
        .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
        .setSubject(claims.userId)
        .setIssuer(issuer)
        .setAudience(audience)
        .setIssuedAt(Math.floor(now.getTime() / 1000))
        .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
        .setJti(randomBytes(12).toString('base64url'))
        .sign(key);
      return { token, expiresAt };
    },
    async verify(token: string): Promise<SessionClaims | null> {
      try {
        const { payload } = await jwtVerify(token, key, { issuer, audience, algorithms: ['HS256'] });
        const claims = payload as JWTPayload & { wallet?: unknown; sid?: unknown };
        if (typeof claims.sub !== 'string' || typeof claims.wallet !== 'string' || typeof claims.sid !== 'string') return null;
        return { userId: claims.sub, wallet: claims.wallet, sessionId: claims.sid };
      } catch {
        return null;
      }
    },
  };
}

export type SessionSigner = ReturnType<typeof createSessionSigner>;

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function parseCookieHeader(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    const value = part.slice(index + 1).trim();
    try { return decodeURIComponent(value); } catch { return null; }
  }
  return null;
}
