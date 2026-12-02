import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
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
