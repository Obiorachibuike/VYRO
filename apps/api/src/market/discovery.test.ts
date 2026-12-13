import { describe, expect, it } from 'vitest';
import { buildDiscoveryPage } from './discovery.js';
import { UNKNOWN_CHANGES, UNKNOWN_VOLUMES, type TokenSearchResult } from './types.js';

const row = (overrides: Partial<TokenSearchResult> & { mint: string }): TokenSearchResult => ({
  name: null,
  symbol: null,
  imageUrl: null,
  liquidityUsd: null,
  volume24hUsd: null,
  priceUsd: null,
  priceChange24hPct: null,
  marketCapUsd: null,
  fdvUsd: null,
  ageDays: null,
  pairAgeSeconds: null,
  changes: { ...UNKNOWN_CHANGES },
  volumes: { ...UNKNOWN_VOLUMES },
  txns24h: null,
  dexId: null,
  observedAt: new Date().toISOString(),
  provider: 'test',
  ...overrides,
});

const page = (sort: Parameters<typeof buildDiscoveryPage>[0]['sort'], tokens: TokenSearchResult[], limit = 10) =>
  buildDiscoveryPage({ sort, tokens, provider: 'test', limit, observedAt: '2026-01-01T00:00:00.000Z' });

describe('discovery ordering', () => {
  it('orders gainers by 24h change, descending', () => {
    const result = page('gainers', [
      row({ mint: 'a', changes: { ...UNKNOWN_CHANGES, h24Pct: '1.5' } }),
      row({ mint: 'b', changes: { ...UNKNOWN_CHANGES, h24Pct: '42' } }),
      row({ mint: 'c', changes: { ...UNKNOWN_CHANGES, h24Pct: '-9' } }),
    ]);
    expect(result.tokens.map(t => t.mint)).toEqual(['b', 'a', 'c']);
    expect(result.tokens[0].rank).toBe(1);
  });

  it('orders losers ascending, so the biggest faller is first', () => {
    const result = page('losers', [
      row({ mint: 'a', changes: { ...UNKNOWN_CHANGES, h24Pct: '1.5' } }),
      row({ mint: 'b', changes: { ...UNKNOWN_CHANGES, h24Pct: '-40' } }),
      row({ mint: 'c', changes: { ...UNKNOWN_CHANGES, h24Pct: '-2' } }),
    ]);
    expect(result.tokens.map(t => t.mint)).toEqual(['b', 'c', 'a']);
  });

  it('excludes unknown metrics instead of treating them as zero', () => {
    const result = page('gainers', [
      row({ mint: 'known', changes: { ...UNKNOWN_CHANGES, h24Pct: '-5' } }),
      row({ mint: 'unknown', changes: { ...UNKNOWN_CHANGES } }),
    ]);
    // The unknown token must not appear as the biggest loser.
    expect(result.tokens.map(t => t.mint)).toEqual(['known']);
    expect(result.excludedForMissingMetric).toBe(1);
    expect(result.notes.join(' ')).toContain('unknown, not zero');
  });

  it('falls back to FDV for market cap when market cap is absent', () => {
    const result = page('marketCap', [
      row({ mint: 'mcap', marketCapUsd: '500' }),
      row({ mint: 'fdv', marketCapUsd: null, fdvUsd: '900' }),
    ]);
    expect(result.tokens.map(t => t.mint)).toEqual(['fdv', 'mcap']);
  });

  it('orders by total 24h trades for the most-traded list', () => {
    const result = page('traded', [
      row({ mint: 'quiet', txns24h: { buys: 1, sells: 1 } }),
      row({ mint: 'busy', txns24h: { buys: 900, sells: 100 } }),
      row({ mint: 'mid', txns24h: { buys: 50, sells: 50 } }),
    ]);
    expect(result.tokens.map(t => t.mint)).toEqual(['busy', 'mid', 'quiet']);
  });

  it('orders new pairs youngest first and drops rows with no creation time', () => {
    const result = page('new', [
      row({ mint: 'old', pairAgeSeconds: 90_000 }),
      row({ mint: 'fresh', pairAgeSeconds: 30 }),
      row({ mint: 'unknown', pairAgeSeconds: null }),
    ]);
    expect(result.tokens.map(t => t.mint)).toEqual(['fresh', 'old']);
    expect(result.excludedForMissingMetric).toBe(1);
  });

  it('breaks ties on liquidity so the table does not flicker between polls', () => {
    const first = page('gainers', [
      row({ mint: 'low', changes: { ...UNKNOWN_CHANGES, h24Pct: '10' }, liquidityUsd: '100' }),
      row({ mint: 'high', changes: { ...UNKNOWN_CHANGES, h24Pct: '10' }, liquidityUsd: '9000' }),
    ]);
    const second = page('gainers', [
      row({ mint: 'high', changes: { ...UNKNOWN_CHANGES, h24Pct: '10' }, liquidityUsd: '9000' }),
      row({ mint: 'low', changes: { ...UNKNOWN_CHANGES, h24Pct: '10' }, liquidityUsd: '100' }),
    ]);
    expect(first.tokens.map(t => t.mint)).toEqual(second.tokens.map(t => t.mint));
    expect(first.tokens[0].mint).toBe('high');
  });

  it('respects the limit and re-ranks from 1', () => {
    const result = page('volume', [
      row({ mint: 'a', volumes: { ...UNKNOWN_VOLUMES, h24Usd: '3' } }),
      row({ mint: 'b', volumes: { ...UNKNOWN_VOLUMES, h24Usd: '2' } }),
      row({ mint: 'c', volumes: { ...UNKNOWN_VOLUMES, h24Usd: '1' } }),
    ], 2);
    expect(result.tokens.map(t => [t.mint, t.rank])).toEqual([['a', 1], ['b', 2]]);
  });

  it('never claims trending is an investment recommendation', () => {
    const result = page('trending', [row({ mint: 'a' })]);
    expect(result.notes.join(' ')).toContain('not an investment recommendation');
  });
});
