'use client';
import { useState } from 'react';
import Link from 'next/link';
import { Settings as SettingsIcon, ShieldCheck, Trash2 } from 'lucide-react';
import { api, type Capabilities, type Session } from '../../lib/api';
import { useAsync, Card, CardHead, ErrorState, Skeleton, StatusBadge, StatRow, useToast, Modal, CopyButton } from '../../components/ui';
import { PageHeader } from '../../components/page-kit';
import { useWallet } from '../../components/wallet-provider';

export default function SettingsPage() {
  const wallet = useWallet();
  const toast = useToast();
  const capabilities = useAsync<Capabilities>(() => api.get('/v1/capabilities'), []);
  const session = useAsync<Session>(() => api.get('/v1/auth/session'), [wallet.authenticated]);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [busy, setBusy] = useState(false);

  const revoke = async () => {
    setBusy(true);
    try {
      await api.post('/v1/auth/logout');
      toast.push({ tone: 'ok', title: 'Session revoked', body: 'The server-side session row is invalidated and the cookie cleared.' });
      setConfirmRevoke(false);
      await wallet.disconnect();
    } catch (error) {
      toast.push({ tone: 'bad', title: 'Could not revoke session', body: error instanceof Error ? error.message : 'Unknown error' });
    } finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader title="Settings" subtitle="Session state, release gates and the safety constraints this deployment enforces. Nothing here can enable a gated capability from the browser." />

      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <div className="stack">
          <Card>
            <CardHead kicker="SESSION" title="Wallet & authentication" action={session.state.status === 'success' && <StatusBadge tone={session.state.data.authenticated ? 'ok' : 'locked'}>{session.state.data.authenticated ? 'Verified' : 'Anonymous'}</StatusBadge>} />
            <div className="card-pad" style={{ paddingTop: 10 }}>
              {session.state.status === 'loading' && <Skeleton rows={3} />}
              {session.state.status === 'error' && <ErrorState error={session.state.error} onRetry={session.reload} />}
              {session.state.status === 'success' && (
                <>
                  <StatRow label="Connected wallet" value={wallet.address ? <span className="mono">{wallet.address.slice(0, 8)}…{wallet.address.slice(-8)}</span> : 'none'} />
                  <StatRow label="Signing support" value={wallet.connected?.canSignMessage ? 'message signing available' : wallet.connected ? 'unavailable in this wallet' : 'no wallet'} />
                  <StatRow label="Session" value={session.state.data.authenticated ? 'active, server-verified' : 'no verified session'} />
                  <div className="row wrap" style={{ marginTop: 14, gap: 8 }}>
                    {wallet.address && <CopyButton value={wallet.address} label="Copy address" />}
                    {wallet.authenticated && <button className="btn danger sm" onClick={() => setConfirmRevoke(true)}><Trash2 size={13} /> Revoke session</button>}
                    {!wallet.authenticated && wallet.connected && <button className="btn primary sm" onClick={() => void wallet.signIn()}>Verify ownership</button>}
                    {!wallet.connected && <span className="small dim">Connect a wallet from the header to start.</span>}
                  </div>
                </>
              )}
            </div>
          </Card>

          <Card>
            <CardHead kicker="SAFETY" title="Hard constraints" action={<ShieldCheck size={15} className="green" />} />
            <ul className="card-pad tiny muted" style={{ margin: 0, paddingLeft: 34, lineHeight: 2, paddingTop: 12 }}>
              <li>Mainnet Beta only. No cluster switching and no fallback network.</li>
              <li>The RPC genesis hash is verified before any sensitive operation.</li>
              <li>VYRO never requests a seed phrase or private key, and never signs on your behalf.</li>
              <li>A connected address is not a login; sessions require a verified signature.</li>
              <li>Unconfirmed transactions are never presented as successful.</li>
              <li>Token amounts are exact integers end-to-end; no float arithmetic.</li>
            </ul>
          </Card>
        </div>

        <div className="stack">
          <Card>
            <CardHead kicker="RELEASE" title="Capability gates" subtitle="Read-only mirror of the server manifest. Enabling a capability requires deployment configuration plus recorded review and approval." />
            {capabilities.state.status === 'success' && capabilities.state.data.capabilities && (
              <div className="card-pad" style={{ paddingTop: 10 }}>
                {Object.entries(capabilities.state.data.capabilities).map(([name, gate]) => (
                  <div className="stat-row" key={name}>
                    <span className="k" style={{ textTransform: 'capitalize' }}>{name.replace(/([A-Z])/g, ' $1')}</span>
                    <span className="v">
                      {gate.enabled ? <StatusBadge tone="ok">Enabled</StatusBadge> : <span className="row" style={{ gap: 6, justifyContent: 'flex-end' }}><StatusBadge tone="locked">Locked</StatusBadge><span className="tiny dim">{gate.flagSet ? 'flag set' : 'flag unset'}</span></span>}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card>
            <CardHead kicker="LEGAL" title="Risk disclosure" action={<SettingsIcon size={15} className="dim" />} />
            <div className="card-pad tiny muted" style={{ lineHeight: 1.9 }}>
              Trading tokens on Solana Mainnet involves substantial risk, including total loss. VYRO provides tooling and data; it does not provide investment advice and does not custody assets.
              Risk scores are heuristic assessments of observable on-chain properties and are explicitly not safety guarantees.
              <div style={{ marginTop: 10 }}><Link href="/trade" className="blue small">Trading workspace</Link> · <Link href="/discover" className="blue small">Token discovery</Link></div>
            </div>
          </Card>
        </div>
      </div>

      {confirmRevoke && (
        <Modal title="Revoke session" onClose={() => setConfirmRevoke(false)} footer={<>
          <button className="btn ghost" onClick={() => setConfirmRevoke(false)}>Keep session</button>
          <button className="btn danger" onClick={() => void revoke()} disabled={busy}>{busy ? 'Revoking…' : 'Revoke session'}</button>
        </>}>
          <p className="small" style={{ margin: 0 }}>This invalidates the server-side session and disconnects the wallet from this page. Open orders are not affected because no orders can exist while trading is gated.</p>
          <div className="alert info">A revoked session cannot be reused even if the cookie value leaks; only its hash is stored and the row is destroyed.</div>
        </Modal>
      )}
    </>
  );
}
