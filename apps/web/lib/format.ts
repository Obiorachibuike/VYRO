/**
 * Display-only formatting. Amounts arriving from the API are exact strings and
 * are never parsed into floats; only provider percentages are displayed as text.
 */
export function shortenAddress(value: string, leading = 4, trailing = 4): string {
  if (value.length <= leading + trailing + 1) return value;
  return `${value.slice(0, leading)}…${value.slice(-trailing)}`;
}

export function formatUsd(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const [whole, fraction = ''] = value.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const trimmed = fraction.replace(/0+$/, '').slice(0, 2);
  return `$${grouped}${trimmed ? `.${trimmed}` : ''}`;
}

export function formatCompactUsd(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return formatUsd(value);
  if (Math.abs(numeric) >= 1_000_000_000) return `$${(numeric / 1_000_000_000).toFixed(2)}B`;
  if (Math.abs(numeric) >= 1_000_000) return `$${(numeric / 1_000_000).toFixed(2)}M`;
  if (Math.abs(numeric) >= 1_000) return `$${(numeric / 1_000).toFixed(2)}K`;
  if (Math.abs(numeric) < 0.01 && numeric !== 0) return `$${numeric.toPrecision(3)}`;
  return formatUsd(value);
}

export function formatPercent(value: string | null | undefined): { text: string; direction: 'up' | 'down' | 'flat' } | null {
  if (value === null || value === undefined) return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  const direction = numeric > 0 ? 'up' : numeric < 0 ? 'down' : 'flat';
  return { text: `${numeric > 0 ? '+' : ''}${numeric.toFixed(2)}%`, direction };
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return 'unknown';
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return 'unknown';
  const seconds = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86_400)}d ago`;
}

/** Percentage of a supply-like value, formatted without floating-point financial math. */
export function percentOf(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? `${numeric.toFixed(2)}%` : null;
}

export function truncate(value: string, length: number): string {
  return value.length > length ? `${value.slice(0, length)}…` : value;
}

/** Human label for status enums without inventing state that the API did not report. */
export const STATUS_LABEL: Record<string, string> = {
  created: 'Created',
  quoted: 'Quoted',
  reviewed: 'Reviewed',
  prepared: 'Awaiting signature',
  wallet_submitting: 'Signed — submitting',
  submitted: 'Submitted',
  confirmed: 'Confirmed',
  failed: 'Failed',
  expired: 'Expired',
  rejected: 'Cancelled',
  UNKNOWN: 'Not observed',
  PROCESSED: 'Processed (unconfirmed)',
  CONFIRMED: 'Confirmed',
  FINALIZED: 'Finalized',
  FAILED: 'Failed on-chain',
};

/**
 * Percentage change for a table cell.
 *
 * Returns `—` for an unknown value. A provider that did not report a change
 * must never render as `+0.00%`, which would read as "flat" rather than
 * "unknown" and is the kind of invented fact this app must not show.
 */
export function formatChange(value: string | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return '—';
  return `${numeric > 0 ? '+' : ''}${numeric.toFixed(2)}%`;
}

/** CSS class for a signed change value, so the cell can be coloured. */
export function changeTone(value: string | null | undefined): string {
  if (value === null || value === undefined) return 'dim';
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 'dim';
  return numeric >= 0 ? 'up' : 'down';
}
