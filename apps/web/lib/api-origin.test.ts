import { describe, expect, it } from 'vitest';
import { resolveApiOrigin } from './api-origin';

/**
 * These cases encode the production incident this module exists to prevent:
 * a deployed web instance proxying `/api/*` to `127.0.0.1:4000`, which can
 * never work in a serverless container and surfaced as a generic network error.
 */
describe('resolveApiOrigin', () => {
  it('rejects a missing origin in production instead of defaulting to localhost', () => {
    const result = resolveApiOrigin({ NODE_ENV: 'production' });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.reason).toContain('API_INTERNAL_URL');
  });

  it.each(['http://127.0.0.1:4000', 'http://localhost:4000', 'http://0.0.0.0:4000', 'http://[::1]:4000'])(
    'rejects the loopback origin %s in production',
    value => {
      const result = resolveApiOrigin({ NODE_ENV: 'production', API_INTERNAL_URL: value });
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error('expected failure');
      expect(result.reason).toMatch(/cannot serve requests from a deployed web instance/);
    },
  );

  it('accepts a public https origin in production', () => {
    const result = resolveApiOrigin({ NODE_ENV: 'production', API_INTERNAL_URL: 'https://api.vyro.app' });
    expect(result).toEqual({ ok: true, origin: 'https://api.vyro.app' });
  });

  it('keeps a sub-path and drops a trailing slash', () => {
    const result = resolveApiOrigin({ NODE_ENV: 'production', API_INTERNAL_URL: 'https://api.vyro.app/v1/' });
    expect(result).toEqual({ ok: true, origin: 'https://api.vyro.app/v1' });
  });

  it('keeps the localhost default in development', () => {
    const result = resolveApiOrigin({ NODE_ENV: 'development' });
    expect(result).toEqual({ ok: true, origin: 'http://127.0.0.1:4000' });
  });

  it.each(['api.vyro.app', '/relative/path', 'ftp://api.vyro.app', 'not a url'])(
    'rejects the malformed value %s',
    value => {
      const result = resolveApiOrigin({ NODE_ENV: 'production', API_INTERNAL_URL: value });
      expect(result.ok).toBe(false);
    },
  );

  it('treats an empty string as unset', () => {
    const result = resolveApiOrigin({ NODE_ENV: 'production', API_INTERNAL_URL: '   ' });
    expect(result.ok).toBe(false);
  });
});
