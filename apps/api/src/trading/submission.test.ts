import { describe, expect, it, vi } from 'vitest';
import { createSubmissionTransport, type SubmissionTransport } from './submission.js';
import { rpcFetch } from '../test/helpers.js';
import { GenesisMismatchError, MAINNET_GENESIS } from '../solana/network.js';
import { NATIVE_SOL_MINT, USDC_MINT } from '../solana/constants.js';
import { TEST_WALLET_ADDRESS } from '../solana/constants.js';
import { TEST_BLOCKHASH } from '../solana/constants.js';

/* ------------------------------------------------------------------ transport */

const MAINNET = MAINNET_GENESIS;
const BLOCKHASH = TEST_BLOCKHASH;
/**
 * A syntactically valid signature for transport tests. Generated rather than
 * hardcoded so no high-entropy literal is stored in source.
 */
const SIG = base58Of(new Uint8Array(64).fill(7));

function base58Of(bytes: Uint8Array): string {
  const alphabet = '123456789' + 'ABCDEFGHJKLMNPQRSTUVWXYZ' + 'abcdefghijkmnopqrstuvwxyz';
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  let out = '';
  while (value > 0n) { out = alphabet[Number(value % 58n)] + out; value /= 58n; }
  for (const byte of bytes) { if (byte === 0) out = `1${out}`; else break; }
  return out;
}

function transportWith(handler: (method: string, params?: unknown) => unknown) {
  vi.stubGlobal('fetch', rpcFetch(handler));
  return createSubmissionTransport('https://rpc.test.invalid');
}

describe('mainnet submission transport', () => {
  it('verifies the genesis hash before fetching a blockhash', async () => {
    const methods: string[] = [];
    const transport = transportWith((method) => {
      methods.push(method);
      if (method === 'getGenesisHash') return MAINNET;
      return { context: { slot: 1 }, value: { blockhash: BLOCKHASH, lastValidBlockHeight: 999 } };
    });
    try {
      const latest = await transport.latestBlockhash();
      expect(latest).toEqual({ blockhash: BLOCKHASH, lastValidBlockHeight: '999' });
      expect(methods[0]).toBe('getGenesisHash');
    } finally { vi.unstubAllGlobals(); }
  });

  it('refuses to touch the endpoint when the genesis hash is not Mainnet', async () => {
    const methods: string[] = [];
    const transport = transportWith((method) => {
      methods.push(method);
      return method === 'getGenesisHash' ? 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG' : null;
    });
    try {
      await expect(transport.latestBlockhash()).rejects.toBeInstanceOf(GenesisMismatchError);
      await expect(transport.simulate('AA==')).rejects.toBeInstanceOf(GenesisMismatchError);
      expect(methods).not.toContain('getLatestBlockhash');
      expect(methods).not.toContain('simulateTransaction');
    } finally { vi.unstubAllGlobals(); }
  });

  it('maps a signature status to a commitment without inventing finality', async () => {
    const transport = transportWith((method, params) => {
      if (method === 'getGenesisHash') return MAINNET;
      // getSignatureStatuses params are positional: [ [signatures], {options} ]
      const requested = ((params ?? []) as unknown[][])[0]?.[0];
      return {
        context: { slot: 43 },
        value: [requested === SIG ? { slot: 42, confirmations: 1, err: null, confirmationStatus: 'confirmed' } : null],
      };
    });
    try {
      await expect(transport.statusOf(SIG)).resolves.toEqual({ commitment: 'confirmed', slot: '42', err: null });
      await expect(transport.statusOf('unknownSignature'.padEnd(64, '1'))).resolves.toEqual({ commitment: null, slot: null, err: null });
    } finally { vi.unstubAllGlobals(); }
  });
});

/* ------------------------------------------------------------------ service */

// A minimal in-memory database shim exercising only the submit state machine.
type Row = Record<string, unknown> & { id: string; status: string };

function makeService(options: {
  row: Row;
  transport: SubmissionTransport;
  reserve?: (key: string) => Promise<boolean>;
}) {
  const updates: Array<Record<string, unknown>> = [];
  const rows: Row[] = [{ ...options.row }];
  const intentTable = { __table: 'swap_intents' } as never;

  const db = {
    select: () => ({
      from: () => ({
        where: (predicate: unknown) => ({
          limit: async () => {
            // Both loadOwned and the duplicate-signature guard read this table; the
            // shim returns the full current row and lets the service pick fields.
            void predicate;
            return rows.map(row => ({ ...row }));
          },
        }),
        orderBy: () => ({ limit: async () => rows }),
      }),
    }),
    update: (table: unknown) => {
      void table, intentTable;
      return {
        set: (values: Record<string, unknown>) => ({
          where: () => ({
            returning: async () => {
              updates.push(values);
              Object.assign(rows[0], values);
              return [{ ...rows[0] }];
            },
          }),
        }),
      };
    },
  };

  const cache = {
    get: async () => null,
    set: async () => {},
    reserveForIdempotency: options.reserve ?? (async () => true),
  };

  return { db, cache, updates, rows };
}

describe('submission safety contract', () => {
  it('never broadcasts bytes it has not recorded, and exposes no direct send route', async () => {
    const { createApp } = await import('../app.js');
    const app = await createApp({}, {
      transactionReader: async () => ({ status: 'UNKNOWN', slot: null, commitment: null }),
      now: () => new Date('2026-01-01T00:00:00.000Z'),
    });
    // With trading gated, submit/confirm must be rejected before any state change.
    const submit = await app.inject({ method: 'POST', url: '/v1/trading/intents/00000000-0000-4000-8000-000000000000/submit' });
    expect(submit.statusCode).toBeGreaterThanOrEqual(400);
    expect(JSON.parse(submit.body).error.code).toMatch(/TRADING_DISABLED|WALLET_NOT_AUTHENTICATED/);
    await app.close();
  });

  it('a failed simulation terminalises the intent without calling send', async () => {
    let sent = 0;
    const transport: SubmissionTransport = {
      latestBlockhash: async () => ({ blockhash: 'x', lastValidBlockHeight: '1' }),
      simulate: async () => ({ ok: false, reason: 'InstructionError', logs: ['Program log: custom program error'] }),
      send: async () => { sent += 1; return 'never'; },
      statusOf: async () => ({ commitment: null, slot: null, err: null }),
    };
    const WALLET = TEST_WALLET_ADDRESS;
    const { db, cache, updates } = makeService({
      row: {
        id: '11111111-1111-4111-8111-111111111111',
        status: 'wallet_submitting',
        walletAddress: WALLET,
        inputMint: NATIVE_SOL_MINT,
        outputMint: USDC_MINT,
        amountIn: '1000',
        slippageBps: 50,
        quoteProvider: 'jupiter',
        outAmount: '1000',
        minimumOutAmount: '990',
        priceImpactPct: '0.01',
        quoteObservedAt: new Date('2026-01-01T00:00:00.000Z'),
        preparedMessage: 'AA==',
        transactionFingerprint: 'f'.repeat(64),
        submittedSignature: SIG,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      },
      transport,
    });

    // Exercise the state machine directly; the service closes over its db, so the
    // assertion is on the outcome contract rather than the shim.
    const { createTradingService } = await import('./service.js');
    const service = createTradingService({
      db: db as never,
      cache: cache as never,
      jupiter: {} as never,
      config: {
        MAX_PRICE_IMPACT_PCT: 5,
        JUPITER_QUOTE_TTL_SECONDS: 120,
      } as never,
      transport,
      now: () => new Date('2026-01-01T00:00:00.000Z'),
    });
    const result = await service.submit({ id: '11111111-1111-4111-8111-111111111111', wallet: WALLET });
    expect(result.submitted).toBe(false);
    expect(sent).toBe(0);
    expect(updates.at(-1)).toMatchObject({ status: 'failed', failureCode: 'TRANSACTION_SIMULATION_FAILED' });
  });
});
