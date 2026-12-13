'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Search, Star, TrendingDown, TrendingUp } from 'lucide-react';
import { api, type MarketToken } from '../../lib/api';
import { formatCompactUsd, shortenAddress } from '../../lib/format';
import { useAsync, Card, CardHead, ErrorState, Skeleton, EmptyState, DataAge, PercentText, useToast } from '../../components/ui';
import { PageHeader, RequireWallet } from '../../components/page-kit';
import { useWallet } from '../../components/wallet-provider';

type MarketsResponse = { tokens: MarketToken[]; provider: string; observedAt: string; notes: string[] };

const PAGES = ['trending', 'latest', 'search'] as const;

export default function DiscoverPage() {
  const [tab, setTab] = useState<(typeof PAGES)[number]>('trending');
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const wallet = useWallet();
  const toast = useToast();

  const markets = useAsync<MarketsResponse>(() => {
    if (tab === 'search') {
      if (submitted.length < 2) return Promise.resolve({ tokens: [], provider: 'none', observedAt: new Date().toISOString(), notes: ['Enter at least two characters to search.'] });
      return api.get(`/v1/markets/search?q=${encodeURIComponent(submitted)}`);
    }
    return api.get(`/v1/markets/${tab}`);
  }, [tab, submitted]);

  const watchlist = useAsync<{ entries: { mint: string }[] }>(
    () => wallet.authenticated ? api.get('/v1/watchlist') : Promise.resolve({ entries: [] }),
    [wallet.authenticated],
  );
  const watched = useMemo(() => new Set(watchlist.state.status === 'success' ? watchlist.state.data.entries.map(entry => entry.mint) : []), [watchlist.state]);

  const toggleWatch = async (mint: string) => {
    if (!wallet.authenticated) {
      toast.push({ tone: 'bad', title: 'Verify wallet ownership first', body: 'The watchlist is stored per verified account.' });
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

  return (
    <>
      <PageHeader title="Discover" subtitle="Mainnet token activity from the configured market provider. Rows without a verifiable provider observation are excluded rather than estimated." />

      <Card style={{ marginBottom: 14 }}>
        <div className="tabs" style={{ borderBottom: '1px solid var(--border)' }}>
          {PAGES.map(page => (
            <button key={page} className={`tab ${tab === page ? 'active' : ''}`} onClick={() => { setTab(page); setSubmitted(''); setQuery(''); }}>
              {page === 'trending' ? 'Trending' : page === 'latest' ? 'New pairs' : 'Search'}
            </button>
          ))}
        </div>
        {tab === 'search' && (
          <div className="card-pad row" style={{ gap: 10 }}>
            <input
              className="input"
              placeholder="Search by symbol, name or mint address"
              value={query}
              onChange={event => setQuery(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter') setSubmitted(query.trim()); }}
              aria-label="Search tokens"
            />
            <button className="btn" onClick={() => setSubmitted(query.trim())}><Search size={14} /> Search</button>
          </div>
        )}
        {markets.state.status === 'success' && markets.state.data.notes.length > 0 && (
          <div className="card-pad" style={{ paddingTop: 10, paddingBottom: 10 }}>
            {markets.state.data.notes.map(note => <div key={note} className="tiny dim">· {note}</div>)}
          </div>
        )}
      </Card>

      <Card>
        <CardHead
          kicker="MARKETS"
          title={tab === 'trending' ? 'Trending tokens' : tab === 'latest' ? 'Recently observed pairs' : submitted ? `Results for “${submitted}”` : 'Search Mainnet tokens'}
          subtitle={markets.state.status === 'success' ? `Provider ${markets.state.data.provider} · observed ${new Date(markets.state.data.observedAt).toLocaleTimeString()} · ${markets.state.data.tokens.length} rows` : 'Loading provider data'}
        />
        {markets.state.status === 'loading' && <Skeleton rows={8} />}
        {markets.state.status === 'error' && <ErrorState error={markets.state.error} onRetry={markets.reload} />}
        {markets.state.status === 'success' && (markets.state.data.tokens.length === 0 ? (
          <EmptyState icon={<Search size={18} />} title="No tokens to show" description={tab === 'search' ? 'No Mainnet pair matched this query.' : 'The provider returned an empty list. VYRO shows the empty upstream result instead of substituting synthetic data.'} />
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Token</th><th className="num">Price</th><th className="num">24h</th><th className="num">Volume 24h</th>
                  <th className="num">Liquidity</th><th>DEX</th><th>Observed</th><th />
                </tr>
              </thead>
              <tbody>
                {markets.state.data.tokens.map(token => (
                  <tr key={token.mint}>
                    <td>
                      <Link href={`/token/${token.mint}`} className="token-cell">
                        <span className="token-avatar">{(token.symbol ?? '?').slice(0, 3).toUpperCase()}</span>
                        <span className="names"><strong>{token.symbol ?? 'Unknown'}</strong><span>{shortenAddress(token.mint, 4, 4)}</span></span>
                      </Link>
                    </td>
                    <td className="num">{formatCompactUsd(token.priceUsd) ?? <span className="dim">—</span>}</td>
                    <td className="num">
                      {token.priceChange24hPct === null ? <span className="dim">—</span> : (
                        <span className={Number(token.priceChange24hPct) >= 0 ? 'up' : 'down'} style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                          {Number(token.priceChange24hPct) >= 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
                          {Math.abs(Number(token.priceChange24hPct)).toFixed(2)}%
                        </span>
                      )}
                    </td>
                    <td className="num">{formatCompactUsd(token.volume24hUsd) ?? <span className="dim">—</span>}</td>
                    <td className="num">{formatCompactUsd(token.liquidityUsd) ?? <span className="dim">—</span>}</td>
                    <td className="small muted">{token.dexId ?? <span className="dim">—</span>}</td>
                    <td className="small"><DataAge iso={token.observedAt} /></td>
                    <td>
                      <button className="btn ghost sm" onClick={() => void toggleWatch(token.mint)} aria-label={watched.has(token.mint) ? 'Remove from watchlist' : 'Add to watchlist'} title={wallet.authenticated ? undefined : 'Verify wallet ownership to use the watchlist'}>
                        <Star size={13} fill={watched.has(token.mint) ? 'var(--green)' : 'none'} color={watched.has(token.mint) ? 'var(--green)' : undefined} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </Card>
    </>
  );
}
