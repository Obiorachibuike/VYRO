import { describe, expect, it } from 'vitest';
import { createReadinessProbe } from './readiness.js';

const run = process.env.RUN_SERVICE_INTEGRATION === '1';
describe.skipIf(!run)('real PostgreSQL and Redis integration', () => {
  it('checks both services and releases resources', async () => {
    expect(process.env.DATABASE_URL).toBeTruthy(); expect(process.env.REDIS_URL).toBeTruthy();
    const probe = createReadinessProbe(process.env.DATABASE_URL, process.env.REDIS_URL);
    try { expect(await probe.check()).toEqual({ database: 'ok', redis: 'ok' }); }
    finally { await probe.close(); }
  }, 10000);
});
