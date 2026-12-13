import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';
import { buildTestApp } from './test/helpers.js';

describe('configuration', () => {
  it('rejects any non-Mainnet cluster', () => {
    for (const cluster of ['testnet', 'devnet', 'mainnet', 'MAINNET-BETA', '']) {
      expect(() => loadConfig({ SOLANA_CLUSTER: cluster })).toThrow();
    }
  });

  it('defaults to Mainnet Beta and validates service protocols', () => {
    expect(loadConfig({}).SOLANA_CLUSTER).toBe('mainnet-beta');
    expect(() => loadConfig({ SOLANA_RPC_URL: 'http://insecure.test' })).toThrow();
    expect(() => loadConfig({ SOLANA_WS_URL: 'ws://insecure.test' })).toThrow();
    expect(() => loadConfig({ DATABASE_URL: 'redis://wrong-protocol' })).toThrow();
    expect(() => loadConfig({ PUBLIC_WEB_ORIGIN: 'http://not-https.example' })).toThrow();
  });

  it('reports actionable configuration issues rather than a generic failure', () => {
    try {
      loadConfig({ PORT: '70000' });
      throw new Error('expected failure');
    } catch (error) {
      expect((error as Error).message).toContain('PORT');
    }
  });

  it('requires a strong session secret when present', () => {
    expect(() => loadConfig({ AUTH_SESSION_SECRET: 'short' })).toThrow();
    expect(loadConfig({ AUTH_SESSION_SECRET: 'x'.repeat(32) }).AUTH_SESSION_SECRET).toHaveLength(32);
  });
});

describe('application shell', () => {
  it('separates liveness, readiness and capability reporting', async () => {
    const { app } = await buildTestApp();
    try {
      const health = await app.inject({ method: 'GET', url: '/health' });
      expect(health.statusCode).toBe(200);
      expect(health.json()).toMatchObject({ status: 'ok', service: 'vyro-api', cluster: 'mainnet-beta' });
      expect(health.json()).not.toHaveProperty('dependencies');

      const ready = await app.inject({ method: 'GET', url: '/ready' });
      expect(ready.statusCode).toBe(503);
      expect(ready.json()).toMatchObject({ status: 'not_ready', dependencies: { database: 'not_configured', redis: 'not_configured' } });

      const status = await app.inject({ method: 'GET', url: '/v1/status' });
      expect(status.json().features.trading).toBe('disabled');
    } finally {
      await app.close();
    }
  });

  it('returns structured 404s and never leaks internals', async () => {
    const { app } = await buildTestApp();
    try {
      const missing = await app.inject({ method: 'GET', url: '/nope' });
      expect(missing.statusCode).toBe(404);
      const body = missing.json();
      expect(body.error).toMatchObject({
        code: 'ROUTE_NOT_FOUND',
        referenceId: expect.any(String),
        recovery: expect.any(String),
        operation: expect.stringContaining('GET'),
      });
      expect(missing.body).not.toMatch(/at .*\.ts:\d+/);
    } finally {
      await app.close();
    }
  });

  it('fails closed when a release flag is set', async () => {
    await expect(buildTestApp({ MAINNET_TRADING_ENABLED: 'true' })).rejects.toThrow('MAINNET_TRADING_ENABLED');
    await expect(buildTestApp({ MAINNET_AMM_ENABLED: '1' })).rejects.toThrow('MAINNET_AMM_ENABLED');
  });

  it('exposes capability state that stays closed even with the flag set', async () => {
    const { app } = await buildTestApp({ MAINNET_TRADING_ENABLED: 'false' });
    try {
      const response = await app.inject({ method: 'GET', url: '/v1/capabilities' });
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.capabilities.trading.enabled).toBe(false);
      expect(body.capabilities.trading.missingReleaseRequirements).toContain('securityReviewed');
      expect(body.capabilities.staking.enabled).toBe(false);
    } finally {
      await app.close();
    }
  });

  it('denies auth-dependent routes without a verified session', async () => {
    const { app } = await buildTestApp({ AUTH_SESSION_SECRET: 'x'.repeat(32) });
    try {
      for (const [method, url] of [['GET', '/v1/auth/me'], ['GET', '/v1/trading/intents'], ['POST', '/v1/trading/quote']] as const) {
        const response = await app.inject({ method, url, payload: method === 'POST' ? {} : undefined });
        expect(response.statusCode).toBe(401);
        expect(response.json().error.code).toBe('WALLET_NOT_AUTHENTICATED');
      }
    } finally {
      await app.close();
    }
  });

  it('reports missing auth secret instead of silently allowing sign-in', async () => {
    const { app } = await buildTestApp({});
    try {
      const response = await app.inject({ method: 'POST', url: '/v1/auth/challenge', payload: { wallet: '11111111111111111111111111111111' } });
      expect(response.statusCode).toBe(503);
      expect(response.json().error.code).toBe('AUTH_SECRET_MISSING');
    } finally {
      await app.close();
    }
  });
});
