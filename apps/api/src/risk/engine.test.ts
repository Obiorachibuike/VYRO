import { describe, expect, it } from 'vitest';
import { assessToken, riskCategoryLabel } from './engine.js';
import type { MintObservation } from '../wallet/mint.js';
import type { HolderDistribution, TokenMarket } from '../market/types.js';
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM, USDC_MINT } from '../solana/constants.js';

const baseMint = (overrides: Partial<MintObservation> = {}): MintObservation => ({
  mint: USDC_MINT,
  program: TOKEN_PROGRAM,
  decimals: 6,
  supply: '1000000000000',
  mintAuthority: null,
  freezeAuthority: null,
  isInitialized: true,
  extensions: [],
  metadata: { name: 'Test', symbol: 'TST', uri: 'https://example.test/metadata.json' },
  slot: '100',
  ...overrides,
});

const baseMarket = (overrides: Partial<TokenMarket> = {}): TokenMarket => ({
  mint: USDC_MINT,
  name: 'Test', symbol: 'TST', imageUrl: null, priceUsd: '1', priceChange24hPct: '2', volume24hUsd: '100000',
  liquidityUsd: '250000', marketCapUsd: '1000000', fdvUsd: null, holderCount: null, pairAddress: 'p', dexId: 'raydium',
  pairCreatedAt: null, pairAgeSeconds: null,
  changes: { m5Pct: null, h1Pct: null, h6Pct: null, h24Pct: '2' },
  volumes: { m5Usd: null, h1Usd: null, h6Usd: null, h24Usd: '100000' },
  txns24h: null,
  observedAt: new Date().toISOString(), freshness: 'fresh', provider: 'dexscreener',
  ...overrides,
});

const holders = (topShare: string, more: string[] = []): HolderDistribution => ({
  topHolders: [{ address: 'whale', rawAmount: '1', sharePct: topShare }, ...more.map((share, index) => ({ address: `h${index}`, rawAmount: '1', sharePct: share }))],
  totalAccounts: 100,
  observedAt: new Date().toISOString(),
  provider: 'solana-rpc',
  limitations: ['largest accounts only'],
});

describe('token risk engine', () => {
  it('never returns a "safe" category', () => {
    const assessment = assessToken({ mint: baseMint(), market: baseMarket(), holders: holders('2'), knownMalicious: false });
    expect(assessment.category).toBe('low_information');
    expect(assessment.disclaimer).toContain('not a safety guarantee');
    expect(riskCategoryLabel(assessment.category)).toBe('Limited information');
  });

  it('flags an active mint authority as high risk evidence', () => {
    const assessment = assessToken({ mint: baseMint({ mintAuthority: 'authority' }), market: baseMarket(), holders: null, knownMalicious: false });
    expect(assessment.indicators.find(i => i.code === 'MINT_AUTHORITY_ACTIVE')?.severity).toBe('high');
    expect(assessment.score).toBeGreaterThanOrEqual(22);
  });

  it('flags freeze authority, missing metadata and extension hazards', () => {
    const assessment = assessToken({
      mint: baseMint({ freezeAuthority: 'authority', metadata: null, program: TOKEN_2022_PROGRAM, extensions: ['permanentDelegate', 'transferHook'] }),
      market: baseMarket(),
      holders: holders('3'),
      knownMalicious: false,
    });
    const codes = assessment.indicators.map(indicator => indicator.code);
    expect(codes).toEqual(expect.arrayContaining(['FREEZE_AUTHORITY_ACTIVE', 'METADATA_ABSENT', 'TOKEN_EXTENSION_PERMANENTDELEGATE', 'TOKEN_EXTENSION_TRANSFERHOOK']));
    expect(['high', 'critical']).toContain(assessment.category);
  });

  it('escalates extreme concentration and thin liquidity', () => {
    const assessment = assessToken({ mint: baseMint(), market: baseMarket({ liquidityUsd: '1000' }), holders: holders('65'), knownMalicious: false });
    expect(assessment.category).toBe('critical');
    expect(assessment.indicators.map(indicator => indicator.code)).toEqual(expect.arrayContaining(['LIQUIDITY_VERY_LOW', 'HOLDER_CONCENTRATION_EXTREME']));
  });

  it('treats missing observation as unknown information rather than low risk', () => {
    const assessment = assessToken({ mint: null, market: null, holders: null, knownMalicious: false });
    expect(assessment.category).toBe('unknown');
    expect(assessment.indicators.map(indicator => indicator.code)).toEqual(expect.arrayContaining(['MINT_UNOBSERVED', 'MARKET_DATA_MISSING', 'HOLDER_DATA_UNAVAILABLE']));
    expect(assessment.limitations.length).toBeGreaterThan(0);
  });

  it('marks a known malicious mint critical', () => {
    const assessment = assessToken({ mint: baseMint(), market: baseMarket(), holders: holders('1'), knownMalicious: true });
    expect(assessment.category).toBe('critical');
    expect(assessment.indicators.find(indicator => indicator.code === 'KNOWN_MALICIOUS')?.severity).toBe('critical');
  });

  it('records stale market data as a limitation', () => {
    const assessment = assessToken({ mint: baseMint(), market: baseMarket({ freshness: 'stale' }), holders: holders('1'), knownMalicious: false });
    expect(assessment.indicators.find(indicator => indicator.code === 'MARKET_DATA_STALE')).toBeTruthy();
    expect(assessment.limitations.join(' ')).toContain('no longer reflect current prices');
  });

  it('produces deterministic scores for identical inputs', () => {
    const input = { mint: baseMint({ mintAuthority: 'a' }), market: baseMarket({ liquidityUsd: '10000' }), holders: holders('30'), knownMalicious: false };
    expect(assessToken(input).score).toBe(assessToken(input).score);
  });
});
