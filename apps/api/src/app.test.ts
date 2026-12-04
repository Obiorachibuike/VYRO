import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { loadConfig } from './config.js';

describe('mainnet foundation', () => {
  it('rejects an unsupported network', () => expect(() => loadConfig({ SOLANA_CLUSTER: 'testnet' })).toThrow());
  it('defaults to mainnet', () => expect(loadConfig({ NODE_ENV: 'production' }).SOLANA_CLUSTER).toBe('mainnet-beta'));
  it('serves honest status and structured errors', async () => {
    const app = await createApp({});
    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.json()).toMatchObject({ status: 'ok', cluster: 'mainnet-beta' });
    const status = await app.inject({ method: 'GET', url: '/v1/status' });
    expect(status.json().features.trading).toBe('unavailable');
    const missing = await app.inject({ method: 'GET', url: '/missing' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error).toMatchObject({ code: 'ROUTE_NOT_FOUND', referenceId: expect.any(String), recovery: expect.any(String) });
    await app.close();
  });
});
