'use client';
import { useState } from 'react';
import { BarChart3, TrendingUp } from 'lucide-react';
import { api, type MarketToken } from '../../lib/api';
import { formatCompactUsd, shortenAddress } from '../../lib/format';
import { useAsync, Card, CardHead, ErrorState, Skeleton, EmptyState, DataAge, PercentText, Metric } from '../../components/ui';
import { PageHeader } from '../../components/page-kit';

export default function AnalyticsPage() {
  const [window, setWindow] = useState<'trending' | 'latest'>('trending');
  const markets = useAsync<{ tokens: MarketToken[]; provider: string; observedAt: string; notes: string[] }>(() => api.get(`/v1/markets/${window}`), [window]);

  const tokens = markets.state.status === 'success' ? markets.state.data.tokens : [];
  const ranked = [...tokens].sort((left, right) => Number(right.liquidityUsd ?? 0) - Number(left.liquidityUsd ?? 0)).slice(0, 10);
  const totalLiquidity = tokens.reduce((sum, token) => sum + Number(token.liquidityUsd ?? 0), 0);
  const totalVolume = tokens.reduce((sum, token) => sum + Number(token.volume24hUsd ?? 0), 0);
  const advancing = tokens.filter(token => Number(token.priceChange24hPct ?? 0) > 0).length;
  const maxLiquidity = Math.max(1, ...ranked.map(token => Number(token.liquidityUsd ?? 0)));

  return (
    <>
      <PageHeader title="Analytics" subtitle="Aggregate market statistics computed only from provider observations VYRO actually received. When a token has no observed liquidity or volume, it contributes nothing rather than an estimate." />

      <div className="grid cols-4" style={{ marginBottom: 16 }}>
        <Metric label="Observed tokens" value={markets.state.status === 'success' ? tokens.length : '—'} hint={markets.state.status === 'success' ? `Provider ${markets.state.data.provider}` : 'Loading'} />
        <Metric label="Aggregate liquidity" value={formatCompactUsd(totalLiquidity.toFixed(2)) ?? '—'} hint="Sum over observed pairs" />
        <Metric label="Aggregate 24h volume" value={formatCompactUsd(totalVolume.toFixed(2)) ?? '—'} hint="Sum over observed pairs" />
        <Metric label="Advancing" value={markets.state.status === 'success' ? `${advancing} / ${tokens.length}` : '—'} hint="Tokens with positive 24h change" tone={advancing > tokens.length / 2 ? 'up' : undefined} />
      </div>

      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <Card>
          <CardHead kicker="RANKING" title="Liquidity leaders" subtitle="Top observed pairs by reported liquidity." action={<div className="pill-group">
            <button className={window === 'trending' ? 'active' : ''} onClick={() => setWindow('trending')}>Trending</button>
            <button className={window === 'latest' ? 'active' : ''} onClick={() => setWindow('latest')}>New</button>
          </div>} />
          {markets.state.status === 'loading' && <Skeleton rows={6} />}
          {markets.state.status === 'error' && <ErrorState error={markets.state.error} onRetry={markets.reload} />}
          {markets.state.status === 'success' && ranked.length === 0 && <EmptyState icon={<BarChart3 size={18} />} title="No observations" description="The provider returned no rows for this window." />}
          {ranked.length > 0 && (
            <div className="card-pad stack" style={{ gap: 10 }}>
              {ranked.map(token => (
                <div key={token.mint}>
                  <div className="row between" style={{ marginBottom: 4 }}>
                    <span className="small" style={{ fontWeight: 600 }}>{token.symbol ?? shortenAddress(token.mint, 4, 4)}</span>
                    <span className="mono tiny">{formatCompactUsd(token.liquidityUsd) ?? '—'}</span>
                  </div>
                  <div style={{ height: 5, borderRadius: 3, background: 'var(--surface-3)' }}>
                    <div style={{ height: '100%', width: `${Math.max(2, (Number(token.liquidityUsd ?? 0) / maxLiquidity) * 100)}%`, borderRadius: 3, background: 'var(--green)' }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card>
          <CardHead kicker="MOVERS" title="24h price movement" subtitle="Provider-reported percentage change across the tracked pair." action={<TrendingUp size={15} className="dim" />} />
          {markets.state.status === 'success' && tokens.length === 0 && <EmptyState title="No movers" description="No token observations to rank." />}
          {markets.state.status === 'success' && tokens.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <table className="table">
                <thead><tr><th>Token</th><th className="num">24h</th><th className="num">Volume</th><th>Observed</th></tr></thead>
                <tbody>
                  {[...tokens].sort((left, right) => Number(right.priceChange24hPct ?? 0) - Number(left.priceChange24hPct ?? 0)).slice(0, 10).map(token => (
                    <tr key={token.mint}>
                      <td className="small" style={{ fontWeight: 600 }}>{token.symbol ?? shortenAddress(token.mint, 4, 4)}</td>
                      <td className="num"><PercentText value={token.priceChange24hPct} /></td>
                      <td className="num">{formatCompactUsd(token.volume24hUsd) ?? '—'}</td>
                      <td className="tiny"><DataAge iso={token.observedAt} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {markets.state.status === 'success' && markets.state.data.notes.length > 0 && (
            <div className="card-pad tiny dim">{markets.state.data.notes.map(note => <div key={note}>· {note}</div>)}</div>
          )}
        </Card>
      </div>
    </>
  );
}
