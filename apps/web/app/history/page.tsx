'use client';
import Link from 'next/link';
import { useState } from 'react';
import { ExternalLink, History, RefreshCw } from 'lucide-react';
import { api, type SwapIntent } from '../../lib/api';
import { STATUS_LABEL, shortenAddress, timeAgo } from '../../lib/format';
import { useAsync, Card, CardHead, ErrorState, Skeleton, EmptyState, StatusBadge, StatRow } from '../../components/ui';
import { PageHeader, RequireWallet } from '../../components/page-kit';
import { useWallet } from '../../components/wallet-provider';

type SwapHistory = { intents: SwapIntent[] };
type ObservedTransaction = {
  signature: string; slot: string; blockTime: number | null; err: boolean | null;
  confirmationStatus: string; feeLamports: string | null; programIds: string[];
};

export default function HistoryPage() {
  const wallet = useWallet();
  const [tab, setTab] = useState<'swaps' | 'chain'>('swaps');
  const intents = useAsync<SwapHistory>(() => wallet.authenticated ? api.get('/v1/trading/intents?limit=50') : Promise.resolve({ intents: [] }), [wallet.authenticated]);
  const chain = useAsync<{ transactions: ObservedTransaction[] }>(() => wallet.address ? api.get(`/v1/wallets/${wallet.address}/transactions?limit=25`) : Promise.resolve({ transactions: [] }), [wallet.address]);

  return (
    <>
      <PageHeader title="Activity" subtitle="Your swap intents from the VYRO database alongside transactions observed directly on Mainnet. The two ledgers are shown separately and are never merged into a single implied history." />
      <RequireWallet title="Activity">
        <div className="grid cols-2" style={{ alignItems: 'start' }}>
          <Card>
            <div className="tabs">
              <button className={`tab ${tab === 'swaps' ? 'active' : ''}`} onClick={() => setTab('swaps')}>Swap intents</button>
              <button className={`tab ${tab === 'chain' ? 'active' : ''}`} onClick={() => setTab('chain')}>On-chain</button>
            </div>

            {tab === 'swaps' && (
              <>
                {intents.state.status === 'loading' && <Skeleton rows={4} />}
                {intents.state.status === 'error' && <ErrorState error={intents.state.error} onRetry={intents.reload} />}
                {intents.state.status === 'success' && intents.state.data.intents.length === 0 && (
                  <EmptyState icon={<History size={18} />} title="No swap intents" description={wallet.authenticated ? 'Every swap attempt is recorded here from the moment a quote is requested.' : 'Verify wallet ownership to read your intent history.'} />
                )}
                {intents.state.status === 'success' && intents.state.data.intents.map(intent => (
                  <div key={intent.id} className="card-pad" style={{ borderBottom: '1px solid var(--border)' }}>
                    <div className="row between" style={{ marginBottom: 8 }}>
                      <span className="mono tiny dim">{intent.id.slice(0, 8)} · {timeAgo(intent.createdAt)}</span>
                      <StatusBadge tone={intent.status === 'confirmed' ? 'ok' : ['failed', 'expired', 'rejected'].includes(intent.status) ? 'bad' : 'locked'}>{STATUS_LABEL[intent.status] ?? intent.status}</StatusBadge>
                    </div>
                    <StatRow label="Pair" value={<span className="mono">{shortenAddress(intent.inputMint, 4, 4)} → {shortenAddress(intent.outputMint, 4, 4)}</span>} />
                    <StatRow label="Amount in" value={intent.amountIn} />
                    <StatRow label="Slippage" value={`${intent.slippageBps} bps`} />
                    {intent.submittedSignature && <StatRow label="Signature" value={<a className="blue mono" href={`https://solscan.io/tx/${intent.submittedSignature}`} target="_blank" rel="noreferrer noopener">{shortenAddress(intent.submittedSignature, 8, 8)}</a>} />}
                    {intent.failureCode && <StatRow label="Failure" value={intent.failureCode} />}
                  </div>
                ))}
              </>
            )}

            {tab === 'chain' && (
              <>
                {chain.state.status === 'loading' && <Skeleton rows={4} />}
                {chain.state.status === 'error' && <ErrorState error={chain.state.error} onRetry={chain.reload} />}
                {chain.state.status === 'success' && chain.state.data.transactions.length === 0 && (
                  <EmptyState icon={<History size={18} />} title="No transactions observed" description="Mainnet returned no signatures for this address in the requested window." action={<button className="btn sm" onClick={() => void chain.reload()}><RefreshCw size={12} /> Refresh</button>} />
                )}
                {chain.state.status === 'success' && chain.state.data.transactions.length > 0 && (
                  <div style={{ overflowX: 'auto' }}>
                    <table className="table">
                      <thead><tr><th>Signature</th><th>Slot</th><th>Status</th><th className="num">Fee</th><th /></tr></thead>
                      <tbody>
                        {chain.state.data.transactions.map(transaction => (
                          <tr key={transaction.signature}>
                            <td className="mono tiny break">{shortenAddress(transaction.signature, 8, 8)}</td>
                            <td className="num">{transaction.slot}</td>
                            <td><StatusBadge tone={transaction.err === null ? 'locked' : transaction.err ? 'bad' : 'ok'}>{transaction.err === null ? 'Unknown' : transaction.err ? 'Failed' : STATUS_LABEL[transaction.confirmationStatus] ?? transaction.confirmationStatus}</StatusBadge></td>
                            <td className="num">{transaction.feeLamports ?? '—'}</td>
                            <td><a className="btn ghost sm" href={`https://solscan.io/tx/${transaction.signature}`} target="_blank" rel="noreferrer noopener" aria-label="Open on Solscan"><ExternalLink size={12} /></a></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </Card>

          <Card>
            <CardHead kicker="LEDGER DISCIPLINE" title="Why two sources" />
            <div className="card-pad tiny muted" style={{ lineHeight: 1.9 }}>
              <p style={{ marginTop: 0 }}>A swap intent is VYRO&apos;s record of what you attempted. An on-chain transaction is what Mainnet actually accepted.</p>
              <p>They are shown separately because:</p>
              <ul style={{ paddingLeft: 16, margin: 0 }}>
                <li>An intent can be cancelled or expire without ever touching the chain.</li>
                <li>A wallet can transact outside VYRO, so chain history contains activity VYRO did not orchestrate.</li>
                <li>A submitted transaction is not a successful one until the cluster confirms it.</li>
              </ul>
              <p style={{ marginBottom: 0 }}>Where both exist, the signature is the join key. VYRO matches on that signature and never infers a result from intent state alone.</p>
              <div style={{ marginTop: 12 }}><Link href="/trade" className="blue small">Open trading workspace →</Link></div>
            </div>
          </Card>
        </div>
      </RequireWallet>
    </>
  );
}
