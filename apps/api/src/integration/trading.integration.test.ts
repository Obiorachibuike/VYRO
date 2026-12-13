import { describe, expect, it } from 'vitest';
import { SignJWT } from 'jose';
import {
  address, appendTransactionMessageInstruction, compileTransaction, createTransactionMessage,
  getBase64EncodedWireTransaction, getTransactionDecoder, setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash,
} from '@solana/kit';
import { createHash, randomBytes } from 'node:crypto';
import { buildDatabaseApp, jsonFetch, makeWallet, signMessage } from '../test/helpers.js';
import { createJupiterClient } from '../trading/jupiter.js';
import { createTradingService } from '../trading/service.js';
import { decodePreparedTransaction } from '../trading/transaction.js';
import { applySlippage } from '../solana/amounts.js';
import type { Cache } from '../db/redis.js';
import { loadConfig } from '../config.js';
import { COMPUTE_BUDGET_PROGRAM, NATIVE_SOL_MINT, USDC_MINT } from '../solana/constants.js';
import { TEST_BLOCKHASH } from '../solana/constants.js';

const enabled = (process.env.RUN_DB_INTEGRATION === '1' || process.env.RUN_SERVICE_INTEGRATION === '1') && Boolean(process.env.DATABASE_URL);
const SOL = NATIVE_SOL_MINT;
const USDC = USDC_MINT;
const BLOCKHASH = TEST_BLOCKHASH;
// Generated per run: the value is irrelevant, but a literal secret-shaped string
// in source would be flagged by credential scanners and could be copied by mistake.
const SECRET = randomBytes(32).toString('hex');

function memoryCache(): Cache & { entries: Map<string, unknown> } {
  const entries = new Map<string, unknown>();
  return {
    entries,
    async get<T>(key: string) { return (entries.get(key) as T) ?? null; },
    async set<T>(key: string, value: T) { entries.set(key, value); },
    async reserveForIdempotency(key: string) {
      if (entries.has(key)) return false;
      entries.set(key, '1');
      return true;
    },
  };
}

let nonce = 0;

function compiledSwap(feePayer: string, data?: number[]) {
  nonce += 1;
  const payload = data ?? [1, 2, 3, nonce % 256, Math.floor(nonce / 256) % 256, Math.floor(Math.random() * 256)];
  const message = appendTransactionMessageInstruction(
    { programAddress: address(COMPUTE_BUDGET_PROGRAM), data: new Uint8Array(payload) },
    setTransactionMessageLifetimeUsingBlockhash(
      { blockhash: BLOCKHASH as never, lastValidBlockHeight: 500n },
      setTransactionMessageFeePayer(address(feePayer), createTransactionMessage({ version: 0 })),
    ),
  );
  return compileTransaction(message);
}

/** Unsigned wire form as a provider would return it: zero-filled signature slot. */
function swapTransactionBase64(feePayer: string) {
  const compiled = compiledSwap(feePayer);
  return getBase64EncodedWireTransaction({ ...compiled, signatures: { [feePayer]: new Uint8Array(64) } } as never);
}

/**
 * Simulates the wallet returning a signed copy of exactly the bytes it was
 * given: the same message with the fee-payer signature slot filled. Re-encoding
 * goes through the decoder so the wire format is never corrupted.
 */
function signPrepared(unsignedBase64: string, feePayer: string) {
  const decoded = getTransactionDecoder().decode(new Uint8Array(Buffer.from(unsignedBase64, 'base64')));
  // Distinct signature bytes per call so duplicate-submission protection is
  // tested on message identity, not on an accidentally reused signature.
  const signatureBytes = new Uint8Array(64);
  for (let index = 0; index < 64; index += 1) signatureBytes[index] = Math.floor(Math.random() * 256);
  const signatures = { ...(decoded.signatures as Record<string, Uint8Array>), [feePayer]: signatureBytes };
  return getBase64EncodedWireTransaction({ ...decoded, signatures } as never);
}

function differentMessageSigned(feePayer: string) {
  const compiled = compiledSwap(feePayer, [9, 9, 9, 9]);
  return getBase64EncodedWireTransaction({ ...compiled, signatures: { [feePayer]: new Uint8Array(64).fill(7) } } as never);
}

function jwtFor(secret: string, userId: string, sessionId: string, wallet: string) {
  return new SignJWT({ wallet, sid: sessionId })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(userId).setIssuer('vyro-api').setAudience('vyro-web')
    .setIssuedAt(Math.floor(Date.now() / 1000))
    .setExpirationTime(Math.floor(Date.now() / 1000) + 3600)
    .sign(new TextEncoder().encode(secret));
}

describe.skipIf(!enabled)('wallet authentication over the API', () => {
  it('rejects an unauthenticated challenge request and a signature-free login', async () => {
    const { built } = await buildDatabaseApp();
    try {
      const missing = await built.app.inject({ method: 'POST', url: '/v1/auth/challenge', payload: {} });
      expect(missing.statusCode).toBe(400);

      const challenge = await built.app.inject({ method: 'POST', url: '/v1/auth/challenge', payload: { wallet: '11111111111111111111111111111111' } });
      expect(challenge.statusCode).toBe(200);
      const body = challenge.json();
      expect(body.message).toContain('Nonce:');

      const badSignature = await built.app.inject({
        method: 'POST', url: '/v1/auth/verify',
        payload: { wallet: '11111111111111111111111111111111', nonce: body.nonce, signature: Buffer.alloc(64).toString('base64') },
      });
      expect(badSignature.statusCode).toBe(401);
      expect(badSignature.json().error.code).toBe('AUTH_SIGNATURE_INVALID');
    } finally {
      await built.app.close();
    }
  });

  it('creates a session for a genuine signature and refuses challenge replay', async () => {
    const { built } = await buildDatabaseApp();
    try {
      const { wallet, privateKey } = makeWallet();
      const challenge = (await built.app.inject({ method: 'POST', url: '/v1/auth/challenge', payload: { wallet } })).json();
      const signature = await signMessage(privateKey, challenge.message);

      const verify = await built.app.inject({ method: 'POST', url: '/v1/auth/verify', payload: { wallet, nonce: challenge.nonce, signature } });
      expect(verify.statusCode).toBe(200);
      expect(verify.json()).toMatchObject({ authenticated: true, wallet });
      const cookie = verify.headers['set-cookie'];
      expect(String(cookie)).toContain('vyro_session=');
      expect(String(cookie)).toContain('HttpOnly');

      const session = await built.app.inject({ method: 'GET', url: '/v1/auth/session', headers: { cookie: String(cookie).split(';')[0] } });
      expect(session.json()).toMatchObject({ authenticated: true, wallet });

      const replay = await built.app.inject({ method: 'POST', url: '/v1/auth/verify', payload: { wallet, nonce: challenge.nonce, signature } });
      expect(replay.statusCode).toBe(404);
      expect(replay.json().error.code).toBe('AUTH_CHALLENGE_NOT_FOUND');
    } finally {
      await built.app.close();
    }
  });

  it('rejects a token signed by a foreign secret', async () => {
    const { built } = await buildDatabaseApp();
    try {
      const { wallet } = makeWallet();
      const forged = await jwtFor('attacker-secret-attacker-secret-0000', '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', wallet);
      const response = await built.app.inject({ method: 'GET', url: '/v1/auth/me', headers: { cookie: `vyro_session=${forged}` } });
      expect(response.statusCode).toBe(401);
    } finally {
      await built.app.close();
    }
  });
});

describe.skipIf(!enabled)('swap lifecycle with a real database', () => {
  const config = loadConfig({ DATABASE_URL: process.env.DATABASE_URL, AUTH_SESSION_SECRET: SECRET });

  async function harness(options: { priceImpact?: string; tamperFingerprint?: boolean } = {}) {
    const { built, database } = await buildDatabaseApp();
    const cache = memoryCache();
    const { wallet } = makeWallet();
    const jupiter = createJupiterClient({
      baseUrl: 'https://jup.test.invalid',
      fetchImpl: jsonFetch([
        {
          match: '/quote',
          body: {
            inputMint: SOL, outputMint: USDC, inAmount: '1000000000', outAmount: '145000000',
            otherAmountThreshold: applySlippage(145_000_000n, 50).toString(), swapMode: 'ExactIn', slippageBps: 50,
            priceImpactPct: options.priceImpact ?? '0.01', routePlan: [{ swapInfo: { label: 'Raydium' }, percent: 100 }],
          },
        },
        {
          match: '/swap',
          body: { swapTransaction: swapTransactionBase64(wallet), lastValidBlockHeight: 500, prioritizationFeeLamports: 1000 },
        },
      ]),
    });
    const service = createTradingService({ db: database.db, cache, jupiter, config, now: () => new Date() });
    return { built, database, cache, wallet, service };
  }

  it('quotes, prepares and records a signed transaction exactly once', async () => {
    const { built, database, wallet, service } = await harness();
    try {
      const intent = await service.quote({ wallet, userId: await userId(database), inputMint: SOL, outputMint: USDC, amountIn: 1_000_000_000n, slippageBps: 50 });
      expect(intent.status).toBe('quoted');
      expect(intent.quote?.outAmount).toBe('145000000');
      expect(intent.quote?.minimumOutAmount).toBe('144275000');

      const prepared = await service.prepare({ id: intent.id, wallet });
      expect(prepared.status).toBe('prepared');
      expect(prepared.review?.feePayer).toBe(wallet);
      expect(prepared.preparedTransaction).toBeTruthy();

      const unsigned = decodePreparedTransaction(prepared.preparedTransaction!);
      expect(unsigned.feePayer).toBe(wallet);

      const signed = signPrepared(prepared.preparedTransaction!, wallet);
      const recorded = await service.recordSignedTransaction({ id: intent.id, wallet, signedTransaction: signed });
      expect(recorded.intent.status).toBe('wallet_submitting');
      expect(recorded.signature.length).toBeGreaterThan(64);

      // A repeat submission of the same signed bytes must be refused.
      await expect(service.recordSignedTransaction({ id: intent.id, wallet, signedTransaction: signed }))
        .rejects.toMatchObject({ code: expect.stringMatching(/INTENT_STATE_CONFLICT|TRANSACTION_ALREADY_SUBMITTED|DUPLICATE_OPERATION/) });
    } finally {
      await built.app.close();
    }
  });

  it('rejects quotes that exceed the configured price-impact limit', async () => {
    const { built, database, wallet, service } = await harness({ priceImpact: '99' });
    try {
      await expect(service.quote({ wallet, userId: await userId(database), inputMint: SOL, outputMint: USDC, amountIn: 1_000_000_000n, slippageBps: 50 }))
        .rejects.toMatchObject({ code: 'PRICE_IMPACT_TOO_HIGH' });
    } finally {
      await built.app.close();
    }
  });

  it('rejects signed bytes that do not match the prepared message', async () => {
    const { built, database, wallet, service } = await harness();
    try {
      const intent = await service.quote({ wallet, userId: await userId(database), inputMint: SOL, outputMint: USDC, amountIn: 1_000_000_000n, slippageBps: 50 });
      await service.prepare({ id: intent.id, wallet });
      // Substitute a structurally valid but different message.
      await expect(service.recordSignedTransaction({ id: intent.id, wallet, signedTransaction: differentMessageSigned(wallet) }))
        .rejects.toMatchObject({ code: 'INTENT_MESSAGE_MISMATCH' });
    } finally {
      await built.app.close();
    }
  });

  it('prevents one wallet from acting on another wallet intent', async () => {
    const { built, database, wallet, service } = await harness();
    try {
      const intent = await service.quote({ wallet, userId: await userId(database), inputMint: SOL, outputMint: USDC, amountIn: 1_000_000_000n, slippageBps: 50 });
      const { wallet: attacker } = makeWallet();
      await expect(service.prepare({ id: intent.id, wallet: attacker })).rejects.toMatchObject({ code: 'INTENT_OWNERSHIP_MISMATCH' });
      await expect(service.prepare({ id: '00000000-0000-0000-0000-000000000000', wallet })).rejects.toMatchObject({ code: 'INTENT_NOT_FOUND' });
    } finally {
      await built.app.close();
    }
  });

  it('refuses to prepare a stale quote without contacting the provider', async () => {
    const { built, database, wallet, service } = await harness();
    try {
      const intent = await service.quote({ wallet, userId: await userId(database), inputMint: SOL, outputMint: USDC, amountIn: 1_000_000_000n, slippageBps: 50 });
      // Quote TTL is 15s: simulate 60s of drift for the same intent.
      const slow = createTradingService({ db: database.db, cache: memoryCache(), jupiter: createJupiterClient({ baseUrl: 'https://jup.test.invalid', fetchImpl: jsonFetch([]) }), config, now: () => new Date(Date.now() + 60_000) });
      await expect(slow.prepare({ id: intent.id, wallet })).rejects.toMatchObject({ code: 'QUOTE_EXPIRED' });
    } finally {
      await built.app.close();
    }
  });

  it('terminalises an intent from an RPC observation and never resubmits', async () => {
    const { built, database, wallet, service } = await harness();
    try {
      const intent = await service.quote({ wallet, userId: await userId(database), inputMint: SOL, outputMint: USDC, amountIn: 1_000_000_000n, slippageBps: 50 });
      await service.prepare({ id: intent.id, wallet });
      const prepared = await service.loadOwned(intent.id, wallet);
      await service.recordSignedTransaction({ id: intent.id, wallet, signedTransaction: signPrepared(prepared.preparedMessage!, wallet) });

      const observations = [
        { status: 'UNKNOWN' as const, slot: null, commitment: null },
        { status: 'CONFIRMED' as const, slot: '1', commitment: 'confirmed' as const },
      ];
      // The first observation is ambiguous: it must not be treated as success.
      await expect(service.confirm({ id: intent.id, wallet, observation: observations[0] }))
        .rejects.toMatchObject({ code: 'TRANSACTION_CONFIRMATION_TIMEOUT' });

      const confirmed = await service.confirm({ id: intent.id, wallet, observation: observations[1] });
      expect(confirmed.status).toBe('confirmed');
      expect(confirmed.confirmationStatus).toBe('confirmed');
      // Idempotent: confirming an already-terminal intent returns it unchanged.
      expect((await service.confirm({ id: intent.id, wallet, observation: observations[1] })).status).toBe('confirmed');
    } finally {
      await built.app.close();
    }
  });
});

async function userId(database: { db: import('../db/client.js').Database }) {
  const { users } = await import('../db/schema.js');
  const [row] = await database.db.insert(users).values({ primaryWallet: `w-${createHash('sha256').update(String(Math.random())).digest('hex').slice(0, 20)}` }).returning({ id: users.id });
  return row.id;
}
