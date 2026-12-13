'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { AlertTriangle, ArrowLeft, ShieldQuestion, Star } from 'lucide-react';
import { api, type RiskAssessment, type TokenDetail } from '../../../lib/api';
import { formatCompactUsd, shortenAddress } from '../../../lib/format';
import { NATIVE_SOL_MINT } from '../../../lib/constants';
import { useAsync, Card, CardHead, ErrorState, Skeleton, StatusBadge, StatRow, DataAge, PercentText, CopyButton, useToast } from '../../../components/ui';
import { useWallet } from '../../../components/wallet-provider';

const TABS = ['risk', 'market', 'on-chain'] as const;

export default function TokenPage() {
  const params = useParams<{ mint: string }>();
  const mint = params.mint;
  const [tab, setTab] = useState<(typeof TABS)[number]>('risk');
  const wallet = useWallet();
  const toast = useToast();
  const detail = useAsync<TokenDetail>(() => api.get(`/v1/tokens/${mint}`), [mint]);
  const risk = useAsync<RiskAssessment>(() => api.get(`/v1/tokens/${mint}/risk`), [mint]);

  const addToWatchlist = async () => {
    if (!wallet.authenticated) {
      toast.push({ tone: 'bad', title: 'Verify wallet ownership first', body: 'Watchlists are stored per verified account.' });
      return;
    }
    try {
      await api.post('/v1/watchlist', { mint });
      toast.push({ tone: 'ok', title: 'Added to watchlist' });
    } catch (error) {
      toast.push({ tone: 'bad', title: 'Could not update watchlist', body: error instanceof Error ? error.message : 'Unknown error' });
    }
  };

  const riskValue = risk.state.status === 'success' ? risk.state.data : detail.state.status === 'success' ? detail.state.data.risk : null;
  const token = detail.state.status === 'success' ? detail.state.data : null;

  return (
    <>
      <div className="row" style={{ marginBottom: 14 }}>
        <Link href="/discover" className="btn ghost sm"><ArrowLeft size={13} /> Discover</Link>
      </div>

      {detail.state.status === 'error' && <Card><ErrorState error={detail.state.error} onRetry={detail.reload} /></Card>}
      {detail.state.status === 'loading' && <Card><Skeleton rows={5} /></Card>}

      {token && (
        <>
          <div className="row between wrap" style={{ alignItems: 'flex-start', marginBottom: 16 }}>
            <div>
              <div className="row" style={{ gap: 12 }}>
                <span className="token-avatar" style={{ width: 44, height: 44, fontSize: 14 }}>{(token.market?.symbol ?? token.onChain?.metadata?.symbol ?? '?').slice(0, 3).toUpperCase()}</span>
                <div>
                  <h1 className="page-title" style={{ marginBottom: 2 }}>{token.market?.name ?? token.onChain?.metadata?.name ?? 'Unknown token'}</h1>
                  <div className="row" style={{ gap: 8 }}>
                    <span className="mono dim small">{token.market?.symbol ?? '—'}</span>
                    <span className="mono dim small">{shortenAddress(mint, 6, 6)}</span>
                    <CopyButton value={mint} label="Copy mint" />
                  </div>
                </div>
              </div>
            </div>
            <div className="row" style={{ gap: 8 }}>
              {token.market?.priceUsd && <span className="mono" style={{ fontSize: 20 }}>{formatCompactUsd(token.market.priceUsd)}</span>}
              {token.market?.priceChange24hPct && <PercentText value={token.market.priceChange24hPct} />}
              <button className="btn sm" onClick={() => void addToWatchlist()}><Star size={13} /> Watch</button>
              <Link href={`/trade?input=${NATIVE_SOL_MINT}&output=${mint}`} className="btn primary sm">Trade</Link>
            </div>
          </div>

          {token.onChain && !token.onChain.metadataVerified && (
            <div className="alert warn" style={{ marginBottom: 14 }}>
              <ShieldQuestion size={15} style={{ flex: 'none' }} />
              <div><div className="alert-title">Token metadata is unverified</div>The Metaplex metadata account could not be read for this mint. Names and symbols shown from market providers are not verified on-chain identities.</div>
            </div>
          )}

          <div className="grid cols-4" style={{ marginBottom: 16 }}>
            <div className="card metric"><div className="label">Liquidity</div><div className="value">{formatCompactUsd(token.market?.liquidityUsd) ?? '—'}</div><div className="hint">Provider-reported, single observation</div></div>
            <div className="card metric"><div className="label">24h volume</div><div className="value">{formatCompactUsd(token.market?.volume24hUsd) ?? '—'}</div><div className="hint">Across the tracked pair only</div></div>
            <div className="card metric"><div className="label">Market cap</div><div className="value">{formatCompactUsd(token.market?.marketCapUsd) ?? '—'}</div><div className="hint">Derived from reference price</div></div>
            <div className="card metric">
              <div className="label">Risk score</div>
              <div className="value">{riskValue ? `${riskValue.score}/100` : '—'}</div>
              <div className="hint">{riskValue ? <StatusBadge tone={riskValue.category === 'critical' || riskValue.category === 'high' ? 'bad' : riskValue.category === 'elevated' ? 'warn' : 'locked'}>{riskValue.category.replace('_', ' ')}</StatusBadge> : 'Assessing…'}</div>
            </div>
          </div>

          <div className="grid cols-2" style={{ alignItems: 'start' }}>
            <Card>
              <div className="tabs">
                {TABS.map(value => (
                  <button key={value} className={`tab ${tab === value ? 'active' : ''}`} onClick={() => setTab(value)}>
                    {value === 'risk' ? 'Risk analysis' : value === 'market' ? 'Market' : 'On-chain'}
                  </button>
                ))}
              </div>

              {tab === 'risk' && (
                <div className="card-pad">
                  {risk.state.status === 'loading' && <Skeleton rows={6} />}
                  {risk.state.status === 'error' && <ErrorState error={risk.state.error} onRetry={risk.reload} />}
                  {riskValue && (
                    <>
                      <div className="row between" style={{ marginBottom: 6 }}>
                        <span className="kicker">COMPOSITE SCORE</span>
                        <span className="mono">{riskValue.score} / 100</span>
                      </div>
                      <div className="risk-meter" style={{ marginBottom: 16 }}>
                        <div className="needle" style={{ left: `calc(${Math.min(97, riskValue.score)}% )` }} />
                      </div>
                      <div className="stack" style={{ gap: 10 }}>
                        {riskValue.indicators.length === 0 && <div className="small muted">No observable indicators were available. That is not evidence of safety.</div>}
                        {riskValue.indicators.map(indicator => (
                          <div key={indicator.code} className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
                            <StatusBadge tone={indicator.severity === 'critical' || indicator.severity === 'high' ? 'bad' : indicator.severity === 'medium' ? 'warn' : 'locked'}>{indicator.severity}</StatusBadge>
                            <div>
                              <div className="small" style={{ fontWeight: 600 }}>{indicator.code.replace(/_/g, ' ')}</div>
                              <div className="tiny muted" style={{ marginTop: 2, lineHeight: 1.55 }}>{indicator.detail}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                      <hr className="sep" />
                      <div className="kicker" style={{ marginBottom: 6 }}>LIMITATIONS</div>
                      <ul className="tiny muted" style={{ margin: 0, paddingLeft: 16, lineHeight: 1.8 }}>
                        {riskValue.limitations.map(limitation => <li key={limitation}>{limitation}</li>)}
                      </ul>
                      <div className="alert warn" style={{ marginTop: 14 }}>
                        <AlertTriangle size={15} style={{ flex: 'none' }} />
                        <div>{riskValue.disclaimer}</div>
                      </div>
                      <div className="tiny dim" style={{ marginTop: 10 }}>Analyzer {riskValue.analyzerVersion} · analyzed <DataAge iso={riskValue.analyzedAt} /></div>
                    </>
                  )}
                  {risk.state.status === 'error' && detail.state.status === 'success' && (
                    <div className="alert warn"><AlertTriangle size={15} style={{ flex: 'none' }} /><div>Risk assessment is temporarily unavailable. Trading decisions should not rely on this screen until it loads.</div></div>
                  )}
                </div>
              )}

              {tab === 'market' && (
                <div className="card-pad">
                  {token.market ? (
                    <>
                      <StatRow label="Provider" value={token.market.provider} />
                      <StatRow label="DEX" value={token.market.dexId ?? '—'} />
                      <StatRow label="Reference price" value={formatCompactUsd(token.market.priceUsd) ?? '—'} />
                      <StatRow label="24h change" value={token.market.priceChange24hPct === null ? '—' : `${token.market.priceChange24hPct}%`} />
                      <StatRow label="24h volume" value={formatCompactUsd(token.market.volume24hUsd) ?? '—'} />
                      <StatRow label="Liquidity" value={formatCompactUsd(token.market.liquidityUsd) ?? '—'} />
                      <StatRow label="FDV" value={formatCompactUsd(token.market.marketCapUsd) ?? '—'} />
                      <StatRow label="Holders" value={token.market.holderCount?.toString() ?? 'unavailable'} />
                      <StatRow label="Pair" value={token.market.pairAddress ? shortenAddress(token.market.pairAddress, 6, 6) : '—'} />
                      <StatRow label="Freshness" value={`${token.market.freshness} · `} />
                      <div className="tiny dim" style={{ marginTop: 10 }}>Observed <DataAge iso={token.market.observedAt} />. Prices are provider estimates for display, not executable quotes. Execution quotes come only from the swap provider.</div>
                    </>
                  ) : (
                    <div className="state"><strong>No market observation</strong><p>No provider returned a verified pair for this mint. VYRO does not estimate a price.</p></div>
                  )}
                </div>
              )}

              {tab === 'on-chain' && (
                <div className="card-pad">
                  {token.onChain ? (
                    <>
                      <StatRow label="Token program" value={token.onChain.program === 'token-2022' ? 'Token-2022' : 'SPL Token'} />
                      <StatRow label="Decimals" value={token.onChain.decimals} />
                      <StatRow label="Raw supply" value={token.onChain.supply} />
                      <StatRow label="Mint authority" value={token.onChain.mintAuthority ?? 'renounced (none set)'} />
                      <StatRow label="Freeze authority" value={token.onChain.freezeAuthority ?? 'none set'} />
                      <StatRow label="Extensions" value={token.onChain.extensions.length ? token.onChain.extensions.join(', ') : 'none'} />
                      <StatRow label="Observed slot" value={token.onChain.observedSlot} />
                      {token.onChain.metadata && (
                        <>
                          <hr className="sep" />
                          <StatRow label="Metadata name" value={token.onChain.metadata.name} />
                          <StatRow label="Metadata symbol" value={token.onChain.metadata.symbol} />
                          <StatRow label="Metadata URI" value={token.onChain.metadata.uri ? <a className="blue break" href={token.onChain.metadata.uri} target="_blank" rel="noreferrer noopener">{shortenAddress(token.onChain.metadata.uri, 24, 10)}</a> : '—'} />
                        </>
                      )}
                    </>
                  ) : (
                    <div className="state"><strong>Mint account not readable</strong><p>The RPC did not return the mint account. It may be invalid, or the RPC may be degraded. No on-chain data is fabricated.</p></div>
                  )}
                </div>
              )}
            </Card>

            <div className="stack">
              <Card>
                <CardHead kicker="DILIGENCE" title="Data quality" subtitle="What VYRO could and could not verify for this mint." />
                <div className="card-pad" style={{ paddingTop: 10 }}>
                  <div className="stat-row"><span className="k">On-chain account</span><span className="v">{token.dataQuality.onChainAvailable ? <StatusBadge tone="ok">Read</StatusBadge> : <StatusBadge tone="bad">Unavailable</StatusBadge>}</span></div>
                  <div className="stat-row"><span className="k">Market pair</span><span className="v">{token.dataQuality.marketAvailable ? <StatusBadge tone="ok">Observed</StatusBadge> : <StatusBadge tone="bad">Unavailable</StatusBadge>}</span></div>
                  <div className="stat-row"><span className="k">Providers consulted</span><span className="v">{token.dataQuality.providerCount}</span></div>
                  <div className="stat-row"><span className="k">Cluster</span><span className="v">{token.cluster}</span></div>
                  <div className="stat-row"><span className="k">Retrieved</span><span className="v"><DataAge iso={token.retrievedAt} /></span></div>
                </div>
              </Card>

              <Card>
                <CardHead kicker="SAFETY" title="What VYRO does not claim" />
                <div className="card-pad tiny muted" style={{ lineHeight: 1.8 }}>
                  VYRO never labels a token “safe”. A low score only means the available observations did not surface elevated indicators.
                  Absence of an indicator is not absence of risk. Liquidity, holder concentration and metadata can change after this snapshot.
                </div>
              </Card>
            </div>
          </div>
        </>
      )}
    </>
  );
}
