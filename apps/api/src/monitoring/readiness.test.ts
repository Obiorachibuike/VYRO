import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { loadConfig } from '../config.js';
import { createReadinessProbe } from './readiness.js';

describe('dependency readiness', () => {
  it('reports missing services and closes its probe', async () => {
    const app = await createApp({});
    const response = await app.inject({ url: '/ready' });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ status: 'not_ready', cluster: 'mainnet-beta', dependencies: { database: 'not_configured', redis: 'not_configured' } });
    await app.close();
  });
  it('reports healthy and unhealthy dependencies without exposing their errors', async () => {
    const close = vi.fn();
    const app = await createApp({}, undefined, { check: async () => ({ database: 'ok', redis: 'unavailable' }), close });
    const response = await app.inject({ url: '/ready' });
    expect(response.statusCode).toBe(503); expect(response.json().dependencies.redis).toBe('unavailable');
    await app.close(); expect(close).toHaveBeenCalledOnce();
    const good = await createApp({}, undefined, { check: async () => ({ database: 'ok', redis: 'ok' }), close: async () => {} });
    expect((await good.inject({ url: '/ready' })).statusCode).toBe(200); await good.close();
  });
  it('rejects malformed and wrong protocol URLs without accepting unsupported networks', () => {
    expect(() => loadConfig({ DATABASE_URL: 'redis://localhost:6379' })).toThrow();
    expect(() => loadConfig({ REDIS_URL: 'https://localhost' })).toThrow();
    expect(() => loadConfig({ SOLANA_CLUSTER: 'testnet' })).toThrow();
  });
  it('reports unreachable services as unavailable', async () => {
    const probe = createReadinessProbe('postgresql://localhost:1/vyro', 'redis://localhost:1');
    expect(await probe.check()).toEqual({ database: 'unavailable', redis: 'unavailable' });
    await probe.close();
  });
});
