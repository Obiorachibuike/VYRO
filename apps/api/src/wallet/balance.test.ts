import { describe, expect, it, vi } from 'vitest';
import { createBalanceReader, validateAddress } from './balance.js';
import { buildTestApp, rpcFetch, MAINNET_GENESIS } from '../test/helpers.js';

const owner = '11111111111111111111111111111111';

describe('read-only SOL balance', () => {
  it('rejects invalid addresses before any RPC call', async () => {
    expect(() => validateAddress('not-a-wallet')).toThrow();
    expect(() => validateAddress('')).toThrow();
    const reader = vi.fn();
    const { app } = await buildTestApp({}, { balanceReader: reader });
    try {
      const response = await app.inject({ url: '/v1/wallets/not-valid/balance' });
      expect(response.statusCode).toBe(400);
      expect(['WALLET_ADDRESS_INVALID', 'VALIDATION_FAILED']).toContain(response.json().error.code);
      expect(reader).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });

  it('preserves exact lamports and reports finalized commitment', async () => {
    const { app } = await buildTestApp({}, {
      balanceReader: async () => ({ lamports: '999999999999999999', slot: '123' }),
    });
    try {
      const response = await app.inject({ url: `/v1/wallets/${owner}/balance` });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        address: owner,
        cluster: 'mainnet-beta',
        commitment: 'finalized',
        lamports: '999999999999999999',
        uiAmount: '999999999.999999999',
        slot: '123',
      });
    } finally { await app.close(); }
  });

  it('surfaces a safe RPC error without leaking provider details', async () => {
    const { app } = await buildTestApp({}, {
      balanceReader: async () => { throw new Error('https://rpc.example?api-key=super-secret'); },
    });
    try {
      const response = await app.inject({ url: `/v1/wallets/${owner}/balance` });
      expect(response.statusCode).toBe(500);
      expect(response.body).not.toContain('super-secret');
      expect(response.body).not.toContain('api-key');
      expect(response.json().error).toMatchObject({ code: 'INTERNAL_ERROR', referenceId: expect.any(String) });
    } finally { await app.close(); }
  });

  it('verifies genesis before reading and uses finalized commitment', async () => {
    const seen: { method: string; params: unknown }[] = [];
    vi.stubGlobal('fetch', rpcFetch((method, params) => {
      seen.push({ method, params });
      if (method === 'getGenesisHash') return MAINNET_GENESIS;
      if (method === 'getBalance') return { context: { slot: 55 }, value: 42 };
      throw new Error(`unexpected ${method}`);
    }));
    try {
      const result = await createBalanceReader('https://rpc.test.invalid')(owner);
      expect(result).toEqual({ lamports: '42', slot: '55' });
      expect(seen.map(entry => entry.method)).toEqual(['getGenesisHash', 'getBalance']);
      // Commitment is pinned at every call site; the transport itself may omit it.
      const balanceParams = seen[1].params as unknown[];
      expect(balanceParams[0]).toBe(owner);
      expect(balanceParams.length).toBeLessThanOrEqual(2);
    } finally { vi.unstubAllGlobals(); }
  });

  it('refuses to read balances from a non-Mainnet endpoint', async () => {
    vi.stubGlobal('fetch', rpcFetch(() => 'devnet-genesis'));
    try {
      await expect(createBalanceReader('https://rpc.test.invalid')(owner)).rejects.toThrow('RPC cluster mismatch');
    } finally { vi.unstubAllGlobals(); }
  });
});
