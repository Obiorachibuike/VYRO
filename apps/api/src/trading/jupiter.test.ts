import { describe, expect, it } from 'vitest';
import { createJupiterClient } from './jupiter.js';
import { jsonFetch } from '../test/helpers.js';

const INPUT = 'So11111111111111111111111111111111111111112';
const OUTPUT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

function quote(overrides: Record<string, unknown> = {}) {
  return {
    inputMint: INPUT, outputMint: OUTPUT, inAmount: '1000000000', outAmount: '145000000', otherAmountThreshold: '144275000',
    swapMode: 'ExactIn', slippageBps: 50, priceImpactPct: '0.01', routePlan: [{ swapInfo: { label: 'Raydium' }, percent: 100 }],
    ...overrides,
  };
}

describe('Jupiter quote validation', () => {
  it('accepts a well-formed quote and preserves exact amounts', async () => {
    const client = createJupiterClient({ baseUrl: 'https://jup.test.invalid/swap/v1', fetchImpl: jsonFetch([{ match: '/quote', body: quote() }]) });
    const result = await client.quote({ inputMint: INPUT, outputMint: OUTPUT, amount: 1_000_000_000n, slippageBps: 50 });
    expect(result.outAmount).toBe('145000000');
    expect(result.otherAmountThreshold).toBe('144275000');
  });

  it('rejects mismatched mints, amounts and unsafe thresholds', async () => {
    const cases: { body: unknown; reason: string }[] = [
      { body: quote({ outputMint: 'So11111111111111111111111111111111111111112' }), reason: 'mint' },
      { body: quote({ inAmount: '999' }), reason: 'amount' },
      { body: quote({ otherAmountThreshold: '145000001' }), reason: 'threshold_exceeds_quote' },
      { body: quote({ otherAmountThreshold: '1' }), reason: 'slippage' },
      { body: quote({ outAmount: 'not-a-number' }), reason: 'malformed' },
      { body: { unexpected: true }, reason: 'shape' },
    ];
    for (const testCase of cases) {
      const client = createJupiterClient({ baseUrl: 'https://jup.test.invalid', fetchImpl: jsonFetch([{ match: '/quote', body: testCase.body }]) });
      await expect(client.quote({ inputMint: INPUT, outputMint: OUTPUT, amount: 1_000_000_000n, slippageBps: 50 }))
        .rejects.toMatchObject({ code: 'JUPITER_QUOTE_FAILED' });
    }
  });

  it('surfaces provider failures without leaking the request URL', async () => {
    const client = createJupiterClient({
      baseUrl: 'https://jup.test.invalid?api-key=super-secret',
      fetchImpl: jsonFetch([{ match: '/quote', body: { error: 'rate limited' }, status: 429 }]),
    });
    try {
      await client.quote({ inputMint: INPUT, outputMint: OUTPUT, amount: 1n, slippageBps: 50 });
      throw new Error('expected failure');
    } catch (error) {
      expect((error as { code?: string }).code).toBe('JUPITER_QUOTE_FAILED');
      expect(JSON.stringify(error)).not.toContain('super-secret');
    }
  });

  it('refuses zero amounts client-side', async () => {
    const client = createJupiterClient({ baseUrl: 'https://jup.test.invalid', fetchImpl: jsonFetch([]) });
    await expect(client.quote({ inputMint: INPUT, outputMint: OUTPUT, amount: 0n, slippageBps: 50 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('bounds priority fees when building swap transactions', async () => {
    let body: Record<string, unknown> | null = null;
    const fetchImpl = (async (_input: string | URL | Request, init?: RequestInit) => {
      body = JSON.parse(String(init?.body ?? '{}'));
      return new Response(JSON.stringify({ swapTransaction: 'A'.repeat(100), lastValidBlockHeight: 1234, prioritizationFeeLamports: 5000 }), { headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const client = createJupiterClient({ baseUrl: 'https://jup.test.invalid', fetchImpl });
    const result = await client.buildSwapTransaction({ quote: quote() as never, userPublicKey: INPUT });
    expect(result.lastValidBlockHeight).toBe(1234);
    const fee = body!['prioritizationFeeLamports'] as { priorityLevelWithMaxLamports: { maxLamports: number } };
    expect(fee.priorityLevelWithMaxLamports.maxLamports).toBeLessThanOrEqual(5_000_000);
    expect(body!['wrapAndUnwrapSol']).toBe(true);
  });

  it('rejects a malformed swap response', async () => {
    const client = createJupiterClient({ baseUrl: 'https://jup.test.invalid', fetchImpl: jsonFetch([{ match: '/swap', body: { swapTransaction: '' } }]) });
    await expect(client.buildSwapTransaction({ quote: quote() as never, userPublicKey: INPUT })).rejects.toMatchObject({ code: 'JUPITER_SWAP_FAILED' });
  });
});
