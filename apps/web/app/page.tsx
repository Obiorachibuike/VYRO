'use client';
import Link from 'next/link';
import { ArrowRight, Activity, ShieldAlert, Server, Database, Radio } from 'lucide-react';
import { api, type Capabilities, type MarketToken, type Portfolio, type Readiness } from '../lib/api';
import { formatCompactUsd, shortenAddress } from '../lib/format';
import { useAsync, useLive, Card, CardHead, ErrorState, Skeleton, StatusBadge, Metric, DataAge, EmptyState, LiveIndicator, StaleBanner } from '../components/ui';
import { PageHeader, RequireWallet } from '../components/page-kit';
import { useWallet } from '../components/wallet-provider';

/** Structural guard so a 503 readiness body can be read as data. */
function isPayloadError(value: unknown): value is { status: number; payload: unknown } {
  return typeof value === 'object' && value !== null && 'status' in value && 'payload' in value;
}

export default function OverviewPage() {
  const wallet = useWallet();
  const capabilities = useAsync<Capabilities>(() => api.get('/v1/capabilities'), []);
  const readiness = useAsync<Readiness>(() => api.get<Readiness>('/ready').catch((error: unknown): Readiness => {
    // A 503 readiness response is a valid report (the dependency table is the
    // body), not a transport failure.
    if (isPayloadError(error) && error.status === 503 && error.payload) return error.payload as Readiness;
    throw error;
  }), []);
  // Trending and discovery refresh on a 20s cadence: fast enough to feel live,
  // slow enough to stay well inside provider rate limits (the server caches too).
  const trending = useLive<{ tokens: MarketToken[]; provider: string; observedAt: string; notes: string[] }>(
    () => api.get('/v1/markets/trending'), [], { intervalMs: 20_000 });
  const portfolio = useAsync<Portfolio>(
    () => wallet.address ? api.get(`/v1/wallets/${wallet.address}/portfolio`) : Promise.reject(null),
    [wallet.address],
  );

  const tradingEnabled = capabilities.state.status === 'success' && capabilities.state.data.capabilities.trading?.enabled === true;

  return (
    <>
      <PageHeader
        title="Overview"
        subtitle="Live Mainnet market activity, service health and release gates. Market data loads without a wallet and keeps working when wallet connectivity does not. Every number is either read from the chain, read from a labelled market provider, or explicitly reported as unavailable."
        action={
          <div className="row" style={{ gap: 12, alignItems: 'center' }}>
            <LiveIndicator state={trending.liveState} lastUpdatedAt={trending.lastSuccessAt} />
            <Link href="/discover" className="btn primary">Explore markets <ArrowRight size={14} /></Link>
          </div>
        }
      />

      {trending.stale && (
        <StaleBanner lastUpdatedAt={trending.lastSuccessAt} error={trending.lastError} onRetry={() => void trending.refresh()} />
      )}

      <div className="grid cols-4" style={{ marginBottom: 16 }}>
        <Metric
          label="Portfolio value"
          value={portfolio.state.status === 'success' ? (formatCompactUsd(portfolio.state.data.totals.valuedUsd) ?? '—') : '—'}
          hint={portfolio.state.status === 'success'
            ? `${portfolio.state.data.totals.tokenCount} token positions · ${portfolio.state.data.totals.unvaluedPositions} unpriced`
            : wallet.connected ? 'Reading Mainnet…' : 'Connect a wallet to evaluate holdings'}
        />
        <Metric
          label="SOL balance"
          value={portfolio.state.status === 'success' ? `${Number(portfolio.state.data.sol.uiAmount).toFixed(4)}` : '—'}
          hint={portfolio.state.status === 'success' ? <DataAge iso={portfolio.state.data.freshness.observedAt} /> : 'Lamport-exact balance report'}
        />
        <Metric
          label="Trading release"
          value={<span className={tradingEnabled ? 'green' : 'amber'}>{tradingEnabled ? 'ENABLED' : 'GATED'}</span>}
          hint={tradingEnabled ? 'All gates cleared for this deployment' : 'Fails closed until review, monitoring and approval are recorded'}
        />
        <Metric
          label="Market observations"
          value={trending.state.status === 'success' ? trending.state.data.tokens.length : '—'}
          hint={trending.state.status === 'success'
            ? <>Provider {trending.state.data.provider} · <DataAge iso={trending.state.data.observedAt} staleAfterSeconds={45} /></>
            : 'Reading providers…'}
        />
      </div>

      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <Card>
          <CardHead
            kicker="MARKET"
            title="Trending on Mainnet"
            subtitle="Ranked token activity reported by the configured market provider."
            action={
              <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                <LiveIndicator state={trending.liveState} lastUpdatedAt={trending.lastSuccessAt} />
                <Link href="/discover" className="btn ghost sm">All markets</Link>
              </div>
            }
          />
          {trending.state.status === 'loading' && <Skeleton rows={5} />}
          {trending.state.status === 'error' && <ErrorState error={trending.state.error} onRetry={() => void trending.reload()} />}
          {trending.state.status === 'success' && (trending.state.data.tokens.length === 0
            ? <EmptyState title="No trending tokens reported" description="The market provider returned no eligible Mainnet tokens. This is an upstream empty result, not a VYRO failure." />
            : (
              <div style={{ overflowX: 'auto' }}>
                <table className="table">
                  <thead><tr><th>Token</th><th className="num">Price</th><th className="num">24h</th><th className="num">Liquidity</th></tr></thead>
                  <tbody>
                    {trending.state.data.tokens.slice(0, 6).map(token => (
                      <tr key={token.mint}>
                        <td>
                          <Link href={`/token/${token.mint}`} className="token-cell">
                            <span className="token-avatar">{(token.symbol ?? '?').slice(0, 3).toUpperCase()}</span>
                            <span className="names"><strong>{token.symbol ?? 'Unknown'}</strong><span>{shortenAddress(token.mint, 4, 4)}</span></span>
                          </Link>
                        </td>
                        <td className="num">{formatCompactUsd(token.priceUsd) ?? '—'}</td>
                        <td className={`num ${Number(token.priceChange24hPct ?? 0) >= 0 ? 'up' : 'down'}`}>{token.priceChange24hPct === null ? '—' : `${Number(token.priceChange24hPct) > 0 ? '+' : ''}${Number(token.priceChange24hPct).toFixed(2)}%`}</td>
                        <td className="num">{formatCompactUsd(token.liquidityUsd) ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
        </Card>

        <div className="stack">
          <Card>
            <CardHead kicker="SYSTEM" title="Service readiness" subtitle="Separate liveness from dependency readiness. Trading readiness is tracked independently." action={<button className="btn ghost sm" onClick={() => { void readiness.reload(); void capabilities.reload(); }}>Refresh</button>} />
            <div className="card-pad" style={{ paddingTop: 10 }}>
              {readiness.state.status === 'loading' && <Skeleton rows={3} />}
              {readiness.state.status === 'error' && <ErrorState error={readiness.state.error} onRetry={readiness.reload} />}
              {readiness.state.status === 'success' && (
                <>
                  <div className="stat-row"><span className="k"><Database size={12} /> Database</span><span className="v">{readiness.state.data.dependencies.database}</span></div>
                  <div className="stat-row"><span className="k"><Radio size={12} /> Redis</span><span className="v">{readiness.state.data.dependencies.redis}</span></div>
                  <div className="stat-row"><span className="k"><Server size={12} /> Migrations</span><span className="v">{readiness.state.data.migrations}</span></div>
                  <div className="stat-row"><span className="k"><Activity size={12} /> RPC genesis</span><span className="v">{capabilities.state.status === 'success' ? capabilities.state.data.readiness.rpc : '—'}</span></div>
                </>
              )}
              {capabilities.state.status === 'success' && capabilities.state.data.readiness.failures.length > 0 && (
                <div className="alert warn" style={{ marginTop: 12 }}>
                  <ShieldAlert size={15} style={{ flex: 'none' }} />
                  <div>
                    <div className="alert-title">Readiness warnings</div>
                    {capabilities.state.data.readiness.failures.map(failure => <div key={failure} className="mono tiny">{failure}</div>)}
                  </div>
                </div>
              )}
            </div>
          </Card>

          <Card>
            <CardHead kicker="RELEASE" title="Capability gates" subtitle="Each capability ships independently. A gate only opens when implementation, tests, review, monitoring and approval are all recorded." />
            <div className="card-pad" style={{ paddingTop: 8 }}>
              {capabilities.state.status === 'loading' && <Skeleton rows={4} />}
              {capabilities.state.status === 'error' && <ErrorState error={capabilities.state.error} onRetry={capabilities.reload} />}
              {capabilities.state.status === 'success' && Object.entries(capabilities.state.data.capabilities).slice(0, 8).map(([name, gate]) => (
                <div className="stat-row" key={name}>
                  <span className="k" style={{ textTransform: 'capitalize' }}>{name.replace(/([A-Z])/g, ' $1')}</span>
                  <span className="v">{gate.enabled ? <StatusBadge tone="ok">Enabled</StatusBadge> : <StatusBadge tone="locked">Locked</StatusBadge>}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>

      <div style={{ marginTop: 16 }}>
        <RequireWallet title="Portfolio overview">
          <Card>
            <CardHead kicker="ACCOUNT" title="Your holdings" subtitle="Balances are read live and priced only when a provider observation is available." action={<Link href="/portfolio" className="btn ghost sm">Full portfolio</Link>} />
            {portfolio.state.status === 'success' && (
              <div style={{ overflowX: 'auto' }}>
                <table className="table">
                  <thead><tr><th>Asset</th><th className="num">Amount</th><th className="num">Value</th><th>Source</th></tr></thead>
                  <tbody>
                    <tr>
                      <td><div className="token-cell"><span className="token-avatar">SOL</span><span className="names"><strong>Solana</strong><span>native</span></span></div></td>
                      <td className="num">{portfolio.state.data.sol.uiAmount}</td>
                      <td className="num">{formatCompactUsd(portfolio.state.data.sol.valueUsd) ?? <span className="dim">unvalued</span>}</td>
                      <td className="small">{portfolio.state.data.sol.valueStatus}</td>
                    </tr>
                    {portfolio.state.data.positions.slice(0, 5).map(position => (
                      <tr key={`${position.program}:${position.mint}`}>
                        <td><div className="token-cell"><span className="token-avatar">{(position.symbol ?? '?').slice(0, 3).toUpperCase()}</span><span className="names"><strong>{position.symbol ?? 'Unknown'}</strong><span>{shortenAddress(position.mint, 4, 4)}</span></span></div></td>
                        <td className="num">{position.uiAmount}</td>
                        <td className="num">{formatCompactUsd(position.valueUsd) ?? <span className="dim">unpriced</span>}</td>
                        <td className="small">{position.valueStatus}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </RequireWallet>
      </div>
    </>
  );
}
