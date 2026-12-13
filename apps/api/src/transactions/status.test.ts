import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { MAINNET_GENESIS } from '../solana/network.js';
import { createTransactionReader } from './status.js';
const sig = '1'.repeat(64);

describe('transaction reconciliation lookup', () => {
  it.each([
    [null, 'UNKNOWN', null],
    [{ slot: 23, confirmationStatus: 'processed', err: { InstructionError: [0, 'Custom'] }, confirmations: 0, status: { Ok: null } }, 'PROCESSED', 'processed'],
    [{ slot: 23, confirmationStatus: 'confirmed', err: null, confirmations: 1, status: { Ok: null } }, 'CONFIRMED', 'confirmed'],
    [{ slot: 23, confirmationStatus: 'finalized', err: null, confirmations: null, status: { Ok: null } }, 'FINALIZED', 'finalized'],
    [{ slot: 23, confirmationStatus: 'finalized', err: { InstructionError: [0, 'Custom'] }, confirmations: null, status: { Ok: null } }, 'FAILED', 'finalized'],
  ] as const)('maps chain observation %s conservatively', async (value, status, commitment) => {
    const mock = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const req = JSON.parse(String(options?.body));
      const result = req.method === 'getGenesisHash' ? MAINNET_GENESIS : { context: { slot: 30 }, value: [value] };
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: req.id, result }), { headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', mock);
    try {
      expect(await createTransactionReader('https://rpc.example.test')(sig)).toEqual({ status, commitment, slot: value ? '23' : null });
      const request = JSON.parse(String(mock.mock.calls[1][1]?.body));
      expect(request.params[1].searchTransactionHistory).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });
  it('rejects invalid signature before querying and avoids secret leakage', async () => {
    const reader = vi.fn().mockRejectedValue(new Error('secret'));
    const app = await createApp({}, { transactionReader: reader });
    const invalid = await app.inject({ url: '/v1/transactions/not-valid' });
    expect(invalid.statusCode).toBe(400); expect(reader).not.toHaveBeenCalled();
    const error = await app.inject({ url: `/v1/transactions/${sig}` });
    expect(error.statusCode).toBe(503); expect(error.body).not.toContain('secret');
    expect(error.json().error.recovery).toContain('Do not resubmit');
    await app.close();
  });
  it('rejects mismatched cluster without querying transaction', async () => {
    const mock = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const req = JSON.parse(String(options?.body));
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: 'wrong-genesis' }), { headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', mock);
    try { await expect(createTransactionReader('https://rpc.example.test')(sig)).rejects.toThrow('RPC cluster mismatch'); expect(mock).toHaveBeenCalledTimes(1); }
    finally { vi.unstubAllGlobals(); }
  });
});
