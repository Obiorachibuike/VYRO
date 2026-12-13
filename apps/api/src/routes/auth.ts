import type { AppContext } from '../app.js';
import { AppError } from '../errors.js';
import { challengeRequest, verifyRequest } from '../auth/challenge.js';
import { SESSION_COOKIE } from '../auth/session.js';
import { requireUser } from '../http/context.js';

/**
 * Wallet authentication surface.
 *
 * Sequence: POST /v1/auth/challenge → wallet signs the exact text → POST
 * /v1/auth/verify → httpOnly session cookie. The address alone is never
 * treated as proof of ownership.
 */
export function registerAuthRoutes(context: AppContext): void {
  const { app, auth, audit, config } = context;

  app.post('/v1/auth/challenge', async (request, reply) => {
    if (!auth) throw new AppError('AUTH_SECRET_MISSING');
    const body = challengeRequest.parse(request.body ?? {});
    const challenge = await auth.start(body.wallet);
    reply.header('Cache-Control', 'no-store');
    return {
      wallet: challenge.wallet,
      nonce: challenge.nonce,
      message: challenge.message,
      expiresAt: challenge.expiresAt,
      cluster: 'mainnet-beta',
      instructions: 'Sign the message text exactly as provided. Signing costs no fees and creates no transaction.',
    };
  });

  app.post('/v1/auth/verify', async (request, reply) => {
    if (!auth) throw new AppError('AUTH_SECRET_MISSING');
    const body = verifyRequest.parse(request.body ?? {});
    const result = await auth.complete({
      wallet: body.wallet,
      nonce: body.nonce,
      signature: body.signature,
      userAgent: typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : undefined,
    });
    await audit.record({
      actor: { type: 'user', id: result.userId },
      action: 'auth.session_created',
      target: result.wallet,
      outcome: 'success',
    });
    reply.setCookie(SESSION_COOKIE, result.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.NODE_ENV === 'production',
      path: '/',
      expires: result.expiresAt,
    });
    reply.header('Cache-Control', 'no-store');
    return {
      authenticated: true,
      wallet: result.wallet,
      expiresAt: result.expiresAt.toISOString(),
      cluster: 'mainnet-beta',
    };
  });

  app.get('/v1/auth/session', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!request.authUser) return reply.code(401).send({ authenticated: false, error: { code: 'WALLET_NOT_AUTHENTICATED', message: 'This action requires a verified wallet session.', operation: 'GET /v1/auth/session', timestamp: new Date().toISOString(), referenceId: request.id, recovery: 'Connect your wallet and complete sign-in.' } });
    return { authenticated: true, wallet: request.authUser.wallet, userId: request.authUser.userId, cluster: 'mainnet-beta' };
  });

  app.post('/v1/auth/logout', async (request, reply) => {
    const token = request.cookies?.[SESSION_COOKIE] ?? null;
    if (auth && token) {
      const user = request.authUser;
      await auth.revoke(token).catch(() => {});
      if (user) await audit.record({ actor: { type: 'user', id: user.userId }, action: 'auth.session_revoked', target: user.wallet, outcome: 'success' });
    }
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { authenticated: false };
  });

  app.get('/v1/auth/me', async (request) => {
    const user = requireUser(request);
    return { userId: user.userId, wallet: user.wallet, cluster: 'mainnet-beta' };
  });
}
