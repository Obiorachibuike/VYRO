'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Plus, Star, Trash2 } from 'lucide-react';
import { api, type WatchlistEntry } from '../../lib/api';
import { formatCompactUsd, shortenAddress } from '../../lib/format';
import { useAsync, Card, CardHead, ErrorState, Skeleton, EmptyState, DataAge, PercentText, useToast } from '../../components/ui';
import { PageHeader, RequireWallet, ConnectPrompt } from '../../components/page-kit';
import { useWallet } from '../../components/wallet-provider';

export default function WatchlistPage() {
  const wallet = useWallet();
  const toast = useToast();
  const [mint, setMint] = useState('');
  const [busy, setBusy] = useState(false);
  const watchlist = useAsync<{ entries: WatchlistEntry[] }>(
    () => wallet.authenticated ? api.get('/v1/watchlist') : Promise.resolve({ entries: [] }),
    [wallet.authenticated],
  );

  const add = async () => {
    const value = mint.trim();
    if (value.length < 32) { toast.push({ tone: 'bad', title: 'Enter a valid mint address' }); return; }
    setBusy(true);
    try {
      await api.post('/v1/watchlist', { mint: value });
      setMint('');
      toast.push({ tone: 'ok', title: 'Added to watchlist' });
      void watchlist.reload();
    } catch (error) {
      toast.push({ tone: 'bad', title: 'Could not add token', body: error instanceof Error ? error.message : 'Unknown error' });
    } finally { setBusy(false); }
  };

  const remove = async (target: string) => {
    try {
      await api.del(`/v1/watchlist/${target}`);
      toast.push({ tone: 'ok', title: 'Removed from watchlist' });
      void watchlist.reload();
    } catch (error) {
      toast.push({ tone: 'bad', title: 'Could not remove token', body: error instanceof Error ? error.message : 'Unknown error' });
    }
  };

  return (
    <>
      <PageHeader title="Watchlist" subtitle="Tokens you track, stored against your verified wallet account. Market fields are refreshed from the provider on each read; absent observations are shown as unavailable." />
      <RequireWallet title="Watchlist">
        {!wallet.authenticated && <ConnectPrompt message="Verify wallet ownership to load and edit your watchlist. Connecting alone does not authorise storage." />}

        <Card style={{ marginBottom: 14 }}>
          <div className="card-pad row" style={{ gap: 10 }}>
            <input className="input" placeholder="Mint address to track" value={mint} onChange={event => setMint(event.target.value)} aria-label="Mint address" disabled={!wallet.authenticated} />
            <button className="btn primary" onClick={() => void add()} disabled={busy || !wallet.authenticated}><Plus size={14} /> Add</button>
          </div>
        </Card>

        <Card>
          <CardHead kicker="TRACKED" title="Watched tokens" action={watchlist.state.status === 'success' ? <span className="small dim">{watchlist.state.data.entries.length} entries</span> : undefined} />
          {watchlist.state.status === 'loading' && <Skeleton rows={4} />}
          {watchlist.state.status === 'error' && <ErrorState error={watchlist.state.error} onRetry={watchlist.reload} />}
          {watchlist.state.status === 'success' && (watchlist.state.data.entries.length === 0
            ? <EmptyState icon={<Star size={18} />} title="Nothing tracked yet" description={wallet.authenticated ? 'Add a mint above, or star tokens in Discover.' : 'Verify wallet ownership to begin.'} />
            : (
              <div style={{ overflowX: 'auto' }}>
                <table className="table">
                  <thead><tr><th>Token</th><th className="num">Price</th><th className="num">24h</th><th className="num">Liquidity</th><th>Observed</th><th /></tr></thead>
                  <tbody>
                    {watchlist.state.data.entries.map(entry => (
                      <tr key={entry.mint}>
                        <td>
                          <Link href={`/token/${entry.mint}`} className="token-cell">
                            <span className="token-avatar">{(entry.market?.symbol ?? '?').slice(0, 3).toUpperCase()}</span>
                            <span className="names"><strong>{entry.market?.symbol ?? 'Unknown'}</strong><span>{shortenAddress(entry.mint, 5, 5)}</span></span>
                          </Link>
                        </td>
                        <td className="num">{formatCompactUsd(entry.market?.priceUsd) ?? <span className="dim">unavailable</span>}</td>
                        <td className="num"><PercentText value={entry.market?.priceChange24hPct ?? null} /></td>
                        <td className="num">{formatCompactUsd(entry.market?.liquidityUsd) ?? <span className="dim">—</span>}</td>
                        <td className="small"><DataAge iso={entry.market?.observedAt ?? null} /></td>
                        <td><button className="btn ghost sm" onClick={() => void remove(entry.mint)} aria-label={`Remove ${entry.mint}`}><Trash2 size={13} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
        </Card>
      </RequireWallet>
    </>
  );
}
