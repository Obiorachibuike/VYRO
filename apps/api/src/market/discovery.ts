import type { DiscoveryPage, DiscoveryRow, DiscoverySort, TokenSearchResult } from './types.js';

/**
 * Ordering for the discovery surface.
 *
 * The important honesty rule lives here: when a row lacks the metric the user
 * sorted by, it is excluded and counted, never sorted as if the metric were
 * zero. A token with no reported volume is not "the least traded"; it is a
 * token whose volume is unknown.
 */
type SortSpec = {
  /** Metric used for ordering; `null` results are dropped, not treated as zero. */
  read: (row: TokenSearchResult) => number | null;
  direction: 'asc' | 'desc';
};

const numeric = (value: string | null): number | null => {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const SPECS: Record<Exclude<DiscoverySort, 'trending' | 'new'>, SortSpec> = {
  gainers: { read: row => numeric(row.changes.h24Pct), direction: 'desc' },
  losers: { read: row => numeric(row.changes.h24Pct), direction: 'asc' },
  volume: { read: row => numeric(row.volumes.h24Usd), direction: 'desc' },
  liquidity: { read: row => numeric(row.liquidityUsd), direction: 'desc' },
  marketCap: { read: row => numeric(row.marketCapUsd) ?? numeric(row.fdvUsd), direction: 'desc' },
  traded: {
    // Most traded = highest transaction count reported for 24h.
    read: row => (row.txns24h ? row.txns24h.buys + row.txns24h.sells : null),
    direction: 'desc',
  },
};

export type DiscoveryInput = {
  sort: DiscoverySort;
  tokens: TokenSearchResult[];
  provider: string;
  limit: number;
  observedAt: string;
};

/** Applies the ordering. `trending` keeps provider rank; `new` orders by age. */
export function buildDiscoveryPage(input: DiscoveryInput): DiscoveryPage {
  const notes: string[] = [];
  let ordered: TokenSearchResult[];
  let excluded = 0;

  if (input.sort === 'new') {
    const aged = input.tokens.filter(row => row.pairAgeSeconds !== null);
    excluded = input.tokens.length - aged.length;
    ordered = [...aged].sort((a, b) => (a.pairAgeSeconds ?? 0) - (b.pairAgeSeconds ?? 0));
    if (excluded > 0) notes.push(`${excluded} token(s) excluded because the provider did not report a pair creation time.`);
  } else if (input.sort === 'trending') {
    ordered = [...input.tokens];
    notes.push('Trending reflects provider-reported public boost signals and observed liquidity, not an investment recommendation.');
  } else {
    const spec = SPECS[input.sort];
    const scored = input.tokens
      .map(row => ({ row, value: spec.read(row) }))
      .filter((entry): entry is { row: TokenSearchResult; value: number } => entry.value !== null);
    excluded = input.tokens.length - scored.length;
    scored.sort((a, b) => (spec.direction === 'desc' ? b.value - a.value : a.value - b.value));
    ordered = scored.map(entry => entry.row);
    if (excluded > 0) {
      notes.push(`${excluded} token(s) excluded because the provider did not report the metric this list is sorted by. They are unknown, not zero.`);
    }
  }

  // Stable tie-break on liquidity so equal percentages do not reorder randomly
  // between polls, which would make the table look like it was flickering.
  if (input.sort !== 'new' && input.sort !== 'trending') {
    ordered = [...ordered].sort((a, b) => {
      const primary = (() => {
        const spec = SPECS[input.sort as Exclude<DiscoverySort, 'trending' | 'new'>];
        const av = spec.read(a) ?? 0;
        const bv = spec.read(b) ?? 0;
        return spec.direction === 'desc' ? bv - av : av - bv;
      })();
      if (primary !== 0) return primary;
      return (numeric(b.liquidityUsd) ?? 0) - (numeric(a.liquidityUsd) ?? 0);
    });
  }

  const tokens: DiscoveryRow[] = ordered.slice(0, input.limit).map((row, index) => ({ ...row, rank: index + 1 }));
  return {
    sort: input.sort,
    tokens,
    provider: input.provider,
    observedAt: input.observedAt,
    excludedForMissingMetric: excluded,
    notes,
  };
}
