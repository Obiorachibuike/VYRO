import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { MAINNET_GENESIS } from '../solana/network.js';
import { createTokenAccountsReader } from './token-accounts.js';
const owner = '11111111111111111111111111111111';
const rpcUrl = 'https://rpc.example.test';

describe('token accounts', () => {
  it('reads both programs at finalized commitment and preserves exact amounts', async () => {
    const mock = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const request = JSON.parse(String(options?.body));
      const program = request.params?.[1]?.programId;
      const result = request.method === 'getGenesisHash' ? MAINNET_GENESIS : { context: { slot: 42 }, value: [{ pubkey: owner, account: { owner: program, executable: false, lamports: 1, rentEpoch: 0, data: { program: 'spl-token', space: 165, parsed: { type: 'account', info: { owner, mint: owner, state: 'initialized', tokenAmount: { amount: '9007199254740993', decimals: 9 } } } } } }] };
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }), { headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', mock);
    try {
      const data = await createTokenAccountsReader(rpcUrl)(owner);
      expect(data.programs).toHaveLength(2);
      expect(data.programs[0].accounts[0].amount).toBe('9007199254740993');
      expect(data.programs[0].slot).toBe('42');
      expect(mock).toHaveBeenCalledTimes(3);
    } finally { vi.unstubAllGlobals(); }
  });
  it('rejects a cluster mismatch before querying token accounts', async () => {
    const mock = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const request = JSON.parse(String(options?.body));
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: 'wrong-genesis' }), { headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', mock);
    try { await expect(createTokenAccountsReader(rpcUrl)(owner)).rejects.toThrow('RPC cluster mismatch'); expect(mock).toHaveBeenCalledTimes(1); }
    finally { vi.unstubAllGlobals(); }
  });
  it('validates address and reports provider failures without leaking details', async () => {
    const reader = vi.fn().mockRejectedValue(new Error('secret'));
    const app = await createApp({}, undefined, undefined, undefined, reader);
    try {
      expect((await app.inject({ url: '/v1/wallets/invalid/token-accounts' })).statusCode).toBe(400);
      expect(reader).not.toHaveBeenCalled();
      const response = await app.inject({ url: `/v1/wallets/${owner}/token-accounts` });
      expect(response.statusCode).toBe(503); expect(response.body).not.toContain('secret');
    } finally { await app.close(); }
  });
});
