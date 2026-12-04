import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { loadConfig } from '../config.js';
import { MAINNET_GENESIS } from './network.js';

describe('Mainnet enforcement', () => {
  it('rejects unsupported clusters and insecure endpoints', () => {
    expect(() => loadConfig({ SOLANA_CLUSTER: 'testnet' })).toThrow();
    expect(() => loadConfig({ SOLANA_RPC_URL: 'http://example.test' })).toThrow();
    expect(() => loadConfig({ SOLANA_WS_URL: 'ws://example.test' })).toThrow();
  });
  it.each([[MAINNET_GENESIS, 200], ['wrong-genesis', 503]] as const)('reports verified RPC identity', async (genesis, code) => {
    vi.stubGlobal('fetch', vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const req = JSON.parse(String(options?.body));
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: genesis }), { headers: { 'content-type': 'application/json' } });
    }));
    const app = await createApp({ SOLANA_RPC_URL: 'https://rpc.example.test' });
    try {
      const result = await app.inject({ url: '/v1/network' });
      expect(result.statusCode).toBe(code);
      expect(result.json()).toMatchObject({ cluster: 'mainnet-beta', rpc: code === 200 ? 'connected' : 'unavailable' });
      expect(result.headers['cache-control']).toBe('no-store');
    } finally { await app.close(); vi.unstubAllGlobals(); }
  });
});
