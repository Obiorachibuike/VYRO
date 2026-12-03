import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { createBalanceReader, GENESIS } from './balance.js';
const address = '11111111111111111111111111111111';
describe('read-only wallet balance', () => {
  it('returns exact finalized balance without floating point conversion', async () => {
    const reader = vi.fn().mockResolvedValue({ lamports: '9007199254740993', slot: '42' });
    const app = await createApp({}, reader);
    const response = await app.inject({ url: `/v1/wallets/${address}/balance` });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ address, cluster: 'devnet', commitment: 'finalized', lamports: '9007199254740993', slot: '42' });
    expect(reader).toHaveBeenCalledOnce();
    await app.close();
  });
  it('rejects invalid addresses without reaching RPC', async () => {
    const reader = vi.fn(); const app = await createApp({}, reader);
    const result = await app.inject({ url: '/v1/wallets/not-valid/balance' });
    expect(result.statusCode).toBe(400); expect(result.json().error.code).toBe('WALLET_ADDRESS_INVALID'); expect(reader).not.toHaveBeenCalled(); await app.close();
  });
  it('returns a safe error if the RPC fails', async () => {
    const app = await createApp({}, vi.fn().mockRejectedValue(new Error('secret RPC detail')));
    const result = await app.inject({ url: `/v1/wallets/${address}/balance` });
    expect(result.statusCode).toBe(503); expect(result.json().error.code).toBe('RPC_CONNECTION_FAILED'); expect(result.body).not.toContain('secret RPC detail'); await app.close();
  });
});

describe('cluster-verified RPC', () => {
  it('rejects a mismatched genesis before requesting a balance', async () => {
    const original = globalThis.fetch;
    const mock = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const request = JSON.parse(String(options?.body));
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: GENESIS.devnet }), { headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', mock);
    try {
      await expect(createBalanceReader('mainnet-beta', 'https://rpc.example.test')(address)).rejects.toThrow('RPC cluster mismatch');
      expect(mock).toHaveBeenCalledTimes(1);
    } finally { vi.stubGlobal('fetch', original); }
  });
  it.each(['devnet', 'mainnet-beta'] as const)('reads exact finalized balances on verified %s', async (cluster) => {
    const mock = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const request = JSON.parse(String(options?.body));
      const result = request.method === 'getGenesisHash' ? GENESIS[cluster] : { context: { slot: 123 }, value: 1234567890 };
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }), { headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', mock);
    try {
      expect(await createBalanceReader(cluster, 'https://rpc.example.test')(address)).toEqual({ lamports: '1234567890', slot: '123' });
      expect(mock).toHaveBeenCalledTimes(2);
      const second = JSON.parse(String(mock.mock.calls[1][1]?.body));
      expect(second.method).toBe('getBalance');
      expect(second.params[1]?.commitment ?? 'finalized').toBe('finalized');
    } finally { vi.unstubAllGlobals(); }
  });
  it('labels the response as Mainnet when configured', async () => {
    const app = await createApp({ SOLANA_CLUSTER: 'mainnet-beta', SOLANA_RPC_URL: 'https://rpc.example.test' }, vi.fn().mockResolvedValue({ lamports: '1', slot: '2' }));
    const response = await app.inject({ url: `/v1/wallets/${address}/balance` });
    expect(response.json()).toMatchObject({ cluster: 'mainnet-beta', lamports: '1', commitment: 'finalized' });
    expect((await app.inject({ url: '/v1/status' })).json().features.trading).toBe('unavailable');
    await app.close();
  });
});
