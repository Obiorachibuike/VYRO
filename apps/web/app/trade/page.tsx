'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { api, type MarketToken } from '../../lib/api';
import { formatCompactUsd, shortenAddress } from '../../lib/format';
import { useAsync, Card, CardHead, Skeleton, DataAge, PercentText } from '../../components/ui';
import { PageHeader } from '../../components/page-kit';
import { TradePanel } from '../../components/trade-panel';

export default function TradePage() {
  return (
    <>
      <PageHeader title="Trade" subtitle="Wallet-authorised swaps on Solana Mainnet. Every step is separate and auditable: no transaction is signed, submitted or retried without explicit wallet approval and a reconciliation check." />
      <Suspense fallback={<Card><Skeleton rows={6} /></Card>}>
        <TradeWorkspace />
      </Suspense>
    </>
  );
}

function TradeWorkspace() {
  const params = useSearchParams();
  const input = params.get('input') ?? undefined;
  const output = params.get('output') ?? undefined;

  return (
    <div className="grid trade" style={{ alignItems: 'start' }}>
      <TradePanel initialInput={input} initialOutput={output} />
      <MarketColumn inputMint={input} outputMint={output} />
    </div>
  );
}

function MarketColumn({ inputMint, outputMint }: { inputMint?: string; outputMint?: string }) {
  const trending = useAsync<{ tokens: MarketToken[]; provider: string; observedAt: string }>(() => api.get('/v1/markets/trending'), []);
  return (
    <div className="stack">
      <Card>
        <CardHead kicker="LIQUIDITY" title="Reference markets" subtitle="Provider observations are display references only. Executable prices come from the swap quote." />
        {trending.state.status === 'loading' && <Skeleton rows={5} />}
        {trending.state.status === 'success' && (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead><tr><th>Token</th><th className="num">Price</th><th className="num">24h</th></tr></thead>
              <tbody>
                {trending.state.data.tokens.slice(0, 8).map(token => (
                  <tr key={token.mint} className={token.mint === inputMint || token.mint === outputMint ? '' : ''}>
                    <td>
                      <div className="token-cell">
                        <span className="token-avatar">{(token.symbol ?? '?').slice(0, 3).toUpperCase()}</span>
                        <span className="names"><strong>{token.symbol ?? shortenAddress(token.mint, 4, 4)}</strong><span>{formatCompactUsd(token.liquidityUsd) ?? '—'} liq</span></span>
                      </div>
                    </td>
                    <td className="num">{formatCompactUsd(token.priceUsd) ?? '—'}</td>
                    <td className="num"><PercentText value={token.priceChange24hPct} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {trending.state.status === 'success' && (
          <div className="card-pad tiny dim" style={{ paddingTop: 8 }}>Provider {trending.state.data.provider} · <DataAge iso={trending.state.data.observedAt} /></div>
        )}
      </Card>
      <Card>
        <CardHead kicker="RISK" title="Before you trade" />
        <ul className="card-pad tiny muted" style={{ margin: 0, paddingLeft: 34, lineHeight: 1.9, paddingTop: 12 }}>
          <li>A low risk score is not an endorsement and never means “safe”.</li>
          <li>Thin liquidity can move price far beyond the quoted impact.</li>
          <li>Freeze authority, if set, lets the issuer block transfers.</li>
          <li>Quote freshness is bounded; a stale quote is rejected rather than refreshed silently.</li>
          <li>If submission is ambiguous, reconcile — never resubmit blindly.</li>
        </ul>
      </Card>
    </div>
  );
}
