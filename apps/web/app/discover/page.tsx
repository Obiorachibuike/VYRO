'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { RefreshCw, Search, Star } from 'lucide-react';
import { api, type MarketToken } from '../../lib/api';
import { formatCompactUsd, formatChange, changeTone, shortenAddress } from '../../lib/format';
import {
  useAsync, useLive, Card, CardHead, ErrorState, Skeleton, EmptyState, DataAge,
  useToast, LiveIndicator, StaleBanner,
} from '../../components/ui';
import { PageHeader } from '../../components/page-kit';
import { useWallet } from '../../components/wallet-provider';

type Discovery = {
  sort: string;
  tokens: MarketToken[];
  provider: string;
  observedAt: string;
  excludedForMissingMetric: number;
  notes: string[];
};

/** The orderings the API actually implements, with the wording shown to users. */
const SORTS = [
  { id: 'trending', label: 'Trending' },
  { id: 'new', label: 'New pairs' },
  { id: 'gainers', label: 'Gainers' },
  { id: 'losers', label: 'Losers' },
  { id: 'volume', label: 'Volume' },
  { id: 'liquidity', label: 'Liquidity' },
  { id: 'marketCap', label: 'Market cap' },
  { id: 'traded', label: 'Most traded' },
] as const;

/** Renders an exact age as minutes/hours/days, or an explicit dash when unknown. */
function PairAge({ seconds }: { seconds: number | null }) {
  if (seconds === null) return <span className="dim">—</span>;
  const text = seconds < 60 ? `${seconds}s`
    : seconds < 3_600 ? `${Math.floor(seconds / 60)}m`
      : seconds < 86_400 ? `${Math.floor(seconds / 3_600)}h`
        : `${Math.floor(seconds / 86_400)}d`;
  return <span className="small">{text}</span>;
}

export default function DiscoverPage() {
  const [sort, setSort] = useState<(typeof SORTS)[number]['id']>('trending');
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const wallet = useWallet();
  const toast = useToast();

  const searching = submitted.length >= 2;

  // Discovery polls; search does not (it is a one-shot user action).
  const discovery = useLive<Discovery>(
    () => api.get(`/v1/markets/discover?sort=${sort}&limit=30`),
    [sort],
    { intervalMs: 20_000, enabled: !searching },
  );

  const search = useAsync<{ results: MarketToken[]; retrievedAt: string; query: string }>(
    () => (searching
      ? api.get(`/v1/markets/search?q=${encodeURIComponent(submitted)}&limit=30`)
      : Promise.resolve({ results: [], retrievedAt: new Date().toISOString(), query: '' })),
    [submitted, searching],
  );

  const watchlist = useAsync<{ entries: { mint: string }[] }>(
    () => (wallet.authenticated ? api.get('/v1/watchlist') : Promise.resolve({ entries: [] })),
    [wallet.authenticated],
  );
  const watched = useMemo(
    () => new Set(watchlist.state.status === 'success' ? watchlist.state.data.entries.map(entry => entry.mint) : []),
    [watchlist.state],
  );

  const toggleWatch = async (mint: string) => {
    if (!wallet.authenticated) {
      toast.push({ tone: 'bad', title: 'Verify wallet ownership first', body: 'The watchlist is stored per verified account, so it needs a signed challenge once.' });
      return;
    }
    try {
      if (watched.has(mint)) await api.del(`/v1/watchlist/${mint}`);
      else await api.post('/v1/watchlist', { mint });
      toast.push({ tone: 'ok', title: watched.has(mint) ? 'Removed from watchlist' : 'Added to watchlist' });
      void watchlist.reload();
    } catch (error) {
      toast.push({ tone: 'bad', title: 'Watchlist update failed', body: error instanceof Error ? error.message : 'Unknown error' });
    }
  };

  const rows: MarketToken[] = searching
    ? (search.state.status === 'success' ? search.state.data.results : [])
    : (discovery.state.status === 'success' ? discovery.state.data.tokens : []);
  const loading = searching ? search.state.status === 'loading' : discovery.state.status === 'loading';

  return (
    <>
      <PageHeader
        title="Discover"
        subtitle="Live Mainnet pairs from the configured market provider. Lists show only rows the provider actually returned; a missing metric is displayed as unknown, never as zero."
        action={<LiveIndicator state={searching ? 'live' : discovery.liveState} lastUpdatedAt={searching ? (search.state.status === 'success' ? search.state.data.retrievedAt : null) : discovery.lastSuccessAt} />}
      />

      <Card style={{ marginBottom: 14 }}>
        <div className="card-pad row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <input
            className="input"
            placeholder="Search by symbol, name or mint address"
            value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') setSubmitted(query.trim()); }}
            aria-label="Search tokens by symbol, name or mint address"
            style={{ flex: 1, minWidth: 240 }}
          />
          <button className="btn" onClick={() => setSubmitted(query.trim())}><Search size={14} /> Search</button>
          {searching && (
            <button className="btn ghost" onClick={() => { setSubmitted(''); setQuery(''); }}>Clear</button>
          )}
        </div>
        {!searching && (
          <div className="tabs" style={{ borderTop: '1px solid var(--border)', borderBottom: '1px solid var(--border)' }}>
            {SORTS.map(option => (
              <button
                key={option.id}
                className={`tab ${sort === option.id ? 'active' : ''}`}
                onClick={() => setSort(option.id)}
                aria-pressed={sort === option.id}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}
        {!searching && discovery.state.status === 'success' && discovery.state.data.notes.length > 0 && (
          <div className="card-pad" style={{ paddingTop: 10, paddingBottom: 10 }}>
            {discovery.state.data.notes.map(note => <div key={note} className="tiny dim">· {note}</div>)}
          </div>
        )}
      </Card>

      {!searching && discovery.stale && (
        <StaleBanner lastUpdatedAt={discovery.lastSuccessAt} error={discovery.lastError} onRetry={() => void discovery.refresh()} />
      )}

      <Card>
        <CardHead
          kicker="MARKETS"
          title={searching ? `Results for “${submitted}”` : `${SORTS.find(option => option.id === sort)?.label} tokens`}
          subtitle={
            searching
              ? (search.state.status === 'success' ? `${search.state.data.results.length} matches · retrieved ${new Date(search.state.data.retrievedAt).toLocaleTimeString()}` : 'Searching provider')
              : (discovery.state.status === 'success'
                ? `Provider ${discovery.state.data.provider} · ${discovery.state.data.tokens.length} rows · refreshed every 20s`
                : 'Loading provider data')
          }
          action={
            <button className="btn ghost sm" onClick={() => (searching ? void search.reload() : void discovery.refresh())} aria-label="Refresh now">
              <RefreshCw size={13} /> Refresh
            </button>
          }
        />

        {loading && <Skeleton rows={8} />}
        {searching && search.state.status === 'error' && <ErrorState error={search.state.error} onRetry={search.reload} />}
        {!searching && discovery.state.status === 'error' && <ErrorState error={discovery.state.error} onRetry={() => void discovery.reload()} />}

        {!loading && rows.length === 0 && (
          seekingEmpty(searching, search, discovery) && (
            <EmptyState
              icon={<Search size={18} />}
              title={searching ? 'No matching Mainnet pair' : 'No rows for this ranking'}
              description={
                searching
                  ? 'The provider returned no Solana pair for this query. Absence here does not mean the mint is invalid — try the exact mint address.'
                  : 'The provider returned an empty list for this ordering. VYRO shows the empty upstream result rather than substituting synthetic data.'
              }
            />
          )
        )}

        {rows.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: 34 }}>#</th>
                  <th>Token</th>
                  <th className="num">Price</th>
                  <th className="num">1h</th>
                  <th className="num">24h</th>
                  <th className="num">Volume 24h</th>
                  <th className="num">Liquidity</th>
                  <th className="num">MCap</th>
                  <th className="num">Age</th>
                  <th>DEX</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((token, index) => (
                  <tr key={token.mint}>
                    <td className="small dim">{token.rank ?? index + 1}</td>
                    <td>
                      <Link href={`/token/${token.mint}`} className="token-cell">
                        {token.imageUrl
                          // eslint-disable-next-line @next/next/no-img-element
                          ? <img src={token.imageUrl} alt="" className="token-avatar" style={{ objectFit: 'cover' }} loading="lazy" />
                          : <span className="token-avatar">{(token.symbol ?? '?').slice(0, 3).toUpperCase()}</span>}
                        <span className="names">
                          <strong>{token.symbol ?? 'Unknown'}</strong>
                          <span>{shortenAddress(token.mint, 4, 4)}</span>
                        </span>
                      </Link>
                    </td>
                    <td className="num">{formatCompactUsd(token.priceUsd) ?? <span className="dim">—</span>}</td>
                    <td className={`num ${changeTone(token.changes?.h1Pct)}`}>{formatChange(token.changes?.h1Pct)}</td>
                    <td className={`num ${changeTone(token.changes?.h24Pct ?? token.priceChange24hPct)}`}>{formatChange(token.changes?.h24Pct ?? token.priceChange24hPct)}</td>
                    <td className="num">{formatCompactUsd(token.volumes?.h24Usd ?? token.volume24hUsd) ?? <span className="dim">—</span>}</td>
                    <td className="num">{formatCompactUsd(token.liquidityUsd) ?? <span className="dim">—</span>}</td>
                    <td className="num">{formatCompactUsd(token.marketCapUsd) ?? <span className="dim">—</span>}</td>
                    <td className="num"><PairAge seconds={token.pairAgeSeconds ?? null} /></td>
                    <td className="small muted">{token.dexId ?? <span className="dim">—</span>}</td>
                    <td>
                      <button
                        className="btn ghost sm"
                        onClick={() => void toggleWatch(token.mint)}
                        aria-label={watched.has(token.mint) ? 'Remove from watchlist' : 'Add to watchlist'}
                        title={wallet.authenticated ? undefined : 'Verify wallet ownership to use the watchlist'}
                      >
                        <Star size={13} fill={watched.has(token.mint) ? 'var(--green)' : 'none'} color={watched.has(token.mint) ? 'var(--green)' : undefined} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {searching && rows.length > 0 && (
          <div className="card-pad tiny dim" style={{ paddingTop: 8 }}>
            Search covers provider-indexed Solana pairs only. <DataAge iso={search.state.status === 'success' ? search.state.data.retrievedAt : null} />
          </div>
        )}
      </Card>
    </>
  );
}

/** True when the current view has finished loading and legitimately has no rows. */
function seekingEmpty(
  searching: boolean,
  search: { state: { status: string } },
  discovery: { state: { status: string } },
): boolean {
  return searching ? search.state.status === 'success' : discovery.state.status === 'success';
}
