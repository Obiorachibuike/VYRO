import { describe, expect, it, vi } from 'vitest';
import { createMainnetRpc, verifyMainnet, MAINNET_GENESIS, verifyMainnetUrl } from './network.js';
import { buildTestApp, rpcFetch } from '../test/helpers.js';

describe('Mainnet identity enforcement', () => {
  it('accepts the canonical genesis hash', async () => {
    vi.stubGlobal('fetch', rpcFetch(() => MAINNET_GENESIS));
    try {
      await expect(verifyMainnet(createMainnetRpc('https://rpc.test.invalid'), AbortSignal.timeout(1000))).resolves.toBe(MAINNET_GENESIS);
    } finally { vi.unstubAllGlobals(); }
  });

  it('rejects devnet, testnet and arbitrary genesis hashes', async () => {
    for (const genesis of ['EtWTRABZaYq6iMfeYKouRu166VU2xqa1', '4uhcVJyU9pJkvQyS88uRDiswHXSCkY3z', '', '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N']) {
      vi.stubGlobal('fetch', rpcFetch(() => genesis));
      try {
        await expect(verifyMainnet(createMainnetRpc('https://rpc.test.invalid'), AbortSignal.timeout(1000)))
          .rejects.toThrow('RPC cluster mismatch');
      } finally { vi.unstubAllGlobals(); }
    }
  });

  it('never falls back to another endpoint on mismatch', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', rpcFetch((method) => { calls.push(method); return 'wrong-genesis'; }));
    try {
      await expect(verifyMainnetUrl('https://rpc.test.invalid')).rejects.toThrow('RPC cluster mismatch');
      expect(calls).toEqual(['getGenesisHash']);
    } finally { vi.unstubAllGlobals(); }
  });

  it('reports network availability honestly through the API', async () => {
    const failing = await buildTestApp({}, { rpcCheck: async () => { throw new Error('offline'); } });
    try {
      const response = await failing.app.inject({ url: '/v1/network' });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({ cluster: 'mainnet-beta', rpc: 'unavailable' });
      expect(response.headers['cache-control']).toBe('no-store');
    } finally { await failing.app.close(); }

    const healthy = await buildTestApp({}, { rpcCheck: async () => {} });
    try {
      const response = await healthy.app.inject({ url: '/v1/network' });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ cluster: 'mainnet-beta', rpc: 'connected' });
    } finally { await healthy.app.close(); }
  });
});
