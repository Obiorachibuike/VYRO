import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { loadConfig } from './config.js';

describe('devnet foundation', () => {
  it('rejects mainnet configuration', () => expect(() => loadConfig({ SOLANA_CLUSTER: 'mainnet-beta' })).toThrow());
  it('serves honest status and structured errors', async () => {
    const app = await createApp({});
    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.json()).toMatchObject({ status: 'ok', cluster: 'devnet' });
    const status = await app.inject({ method: 'GET', url: '/v1/status' });
    expect(status.json().features.trading).toBe('unavailable');
    const missing = await app.inject({ method: 'GET', url: '/missing' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error).toMatchObject({ code: 'ROUTE_NOT_FOUND', referenceId: expect.any(String), recovery: expect.any(String) });
    await app.close();
  });
});
