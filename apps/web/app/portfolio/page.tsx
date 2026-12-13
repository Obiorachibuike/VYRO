'use client';
import Link from 'next/link';
import { useState } from 'react';
import { RefreshCw, Wallet } from 'lucide-react';
import { api, type Portfolio, type PortfolioPosition } from '../../lib/api';
import { formatCompactUsd, shortenAddress } from '../../lib/format';
import { useAsync, Card, CardHead, ErrorState, Skeleton, EmptyState, StatusBadge, Metric, DataAge, CopyButton } from '../../components/ui';
import { PageHeader, RequireWallet } from '../../components/page-kit';
import { useWallet } from '../../components/wallet-provider';

export default function PortfolioPage() {
  const wallet = useWallet();
  return (
    <>
      <PageHeader title="Portfolio" subtitle="Lamport-exact SOL and token-account balances read directly from Mainnet. Tokens are valued only when a labelled provider observation exists; otherwise they are reported as unpriced." />
      <RequireWallet title="Portfolio">
        {wallet.address && <PortfolioBody address={wallet.address} />}
      </RequireWallet>
    </>
  );
}

function PortfolioBody({ address }: { address: string }) {
  const [refreshToken, setRefreshToken] = useState(0);
  const portfolio = useAsync<Portfolio>(() => api.get(`/v1/wallets/${address}/portfolio`), [address, refreshToken]);
  const data = portfolio.state.status === 'success' ? portfolio.state.data : null;

  return (
    <>
      <div className="row between wrap" style={{ marginBottom: 16 }}>
        <div className="row" style={{ gap: 10 }}>
          <span className="badge ok"><Wallet size={11} /> {shortenAddress(address, 6, 6)}</span>
          <CopyButton value={address} label="Copy address" />
        </div>
        <button className="btn sm" onClick={() => setRefreshToken(value => value + 1)} disabled={portfolio.state.status === 'loading'}>
          <RefreshCw size={13} className={portfolio.state.status === 'loading' ? 'spin' : ''} /> Refresh
        </button>
      </div>

      {portfolio.state.status === 'loading' && <div className="grid cols-4"><Card><Skeleton rows={2} /></Card><Card><Skeleton rows={2} /></Card><Card><Skeleton rows={2} /></Card><Card><Skeleton rows={2} /></Card></div>}
      {portfolio.state.status === 'error' && <Card><ErrorState error={portfolio.state.error} onRetry={portfolio.reload} /></Card>}

      {data && (
        <>
          <div className="grid cols-4" style={{ marginBottom: 16 }}>
            <Metric label="Valued holdings" value={formatCompactUsd(data.totals.valuedUsd) ?? '$0'} hint={`${data.totals.tokenCount} token accounts`} />
            <Metric label="SOL" value={data.sol.uiAmount} hint={`${data.sol.lamports} lamports · ${data.sol.valueStatus}`} />
            <Metric label="Unpriced positions" value={data.totals.unvaluedPositions} hint="No provider price observation" tone={data.totals.unvaluedPositions > 0 ? 'down' : undefined} />
            <Metric label="Snapshot" value={<span style={{ fontSize: 16 }}>slot {data.slot ?? 'unknown'}</span>} hint={<>Commitment {data.commitment} · <DataAge iso={data.freshness.observedAt} /></>} />
          </div>

          {data.freshness.stale && (
            <div className="alert warn" style={{ marginBottom: 14 }}>This snapshot is older than the freshness window. Refresh before acting on it.</div>
          )}

          <Card>
            <CardHead kicker="HOLDINGS" title="Token accounts" subtitle="SPL Token and Token-2022 accounts, with exact raw amounts and per-position valuation status." />
            {data.positions.length === 0 ? (
              <EmptyState icon={<Wallet size={18} />} title="No token accounts" description="This wallet holds no SPL Token or Token-2022 accounts at the observed slot. SOL is reported above." />
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className="table">
                  <thead>
                    <tr><th>Token</th><th>Program</th><th className="num">Raw amount</th><th className="num">UI amount</th><th className="num">Price</th><th className="num">Value</th><th>Valuation</th></tr>
                  </thead>
                  <tbody>
                    {data.positions.map(position => <PositionRow key={`${position.program}:${position.mint}`} position={position} />)}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card style={{ marginTop: 14 }}>
            <CardHead kicker="METHOD" title="How these numbers are produced" />
            <div className="card-pad tiny muted" style={{ lineHeight: 1.9 }}>
              Balances come from <span className="mono">getTokenAccountsByOwner</span> for both token programs plus <span className="mono">getBalance</span> for lamports, at the reported slot and commitment.
              Values are computed only from exact raw amounts and a provider price with an observation timestamp; USD figures are truncated to 8 decimal places and never rounded up.
              {data.limitations.map(limitation => <div key={limitation}>· {limitation}</div>)}
            </div>
          </Card>
        </>
      )}
    </>
  );
}

function PositionRow({ position }: { position: PortfolioPosition }) {
  const tone = position.valueStatus === 'valued' ? 'ok' : position.valueStatus === 'stale' ? 'warn' : 'locked';
  return (
    <tr>
      <td>
        <Link href={`/token/${position.mint}`} className="token-cell">
          <span className="token-avatar">{(position.symbol ?? '?').slice(0, 3).toUpperCase()}</span>
          <span className="names"><strong>{position.symbol ?? 'Unknown mint'}</strong><span>{shortenAddress(position.mint, 5, 5)}</span></span>
        </Link>
      </td>
      <td className="small">{position.program === 'token-2022' ? <span className="amber">Token-2022</span> : 'SPL Token'}</td>
      <td className="num">{position.rawAmount}</td>
      <td className="num">{position.uiAmount}</td>
      <td className="num">{formatCompactUsd(position.priceUsd) ?? <span className="dim">—</span>}</td>
      <td className="num">{formatCompactUsd(position.valueUsd) ?? <span className="dim">—</span>}</td>
      <td><StatusBadge tone={tone}>{position.valueStatus.replace('_', ' ')}</StatusBadge></td>
    </tr>
  );
}
