'use client';
import { useEffect, useRef, useState } from 'react';
import { getWallets } from '@wallet-standard/app';
import type { Wallet } from '@wallet-standard/base';
import type { StandardConnectFeature, StandardDisconnectFeature, StandardEventsFeature } from '@wallet-standard/features';

type Balance = { lamports: string; slot: string; cluster: string; commitment: string };
function sol(lamports: string) { const value = BigInt(lamports); return `${value / 1_000_000_000n}.${(value % 1_000_000_000n).toString().padStart(9, '0')}`; }
export default function WalletPanel({ cluster }: { cluster: 'devnet' | 'mainnet-beta' }) {
  const chain = cluster === 'mainnet-beta' ? 'solana:mainnet' : 'solana:devnet';
  const label = cluster === 'mainnet-beta' ? 'Mainnet Beta' : 'Devnet';
  const [wallets, setWallets] = useState<readonly Wallet[]>([]);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [account, setAccount] = useState('');
  const [balance, setBalance] = useState<Balance | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const requestId = useRef(0);
  useEffect(() => {
    const registry = getWallets();
    const update = () => setWallets(registry.get().filter(w => 'standard:connect' in w.features && w.chains.includes(chain)));
    update(); const offRegister = registry.on('register', update); const offUnregister = registry.on('unregister', update);
    return () => { offRegister(); offUnregister(); };
  }, [chain]);
  useEffect(() => {
    if (!wallet || !('standard:events' in wallet.features)) return;
    const events = (wallet.features as StandardEventsFeature)['standard:events'];
    return events.on('change', ({ accounts }) => {
      if (accounts) { requestId.current++; setLoading(false); setAccount(accounts.find(a => a.chains.includes(chain))?.address ?? ''); setBalance(null); }
    });
  }, [wallet, chain]);
  async function connect(selected: Wallet) {
    const id = ++requestId.current;
    setError(''); setBalance(null); setLoading(true);
    try {
      const result = await (selected.features as StandardConnectFeature)['standard:connect'].connect();
      if (id !== requestId.current) return;
      const eligible = result.accounts.find(a => a.chains.includes(chain));
      if (!eligible) { setWallet(null); setAccount(''); setError(`No ${label}-compatible account was returned. Check your wallet network and try again.`); return; }
      setWallet(selected); setAccount(eligible.address);
    } catch { if (id === requestId.current) setError('Wallet connection was rejected or failed. Try again in your wallet.'); }
    finally { if (id === requestId.current) setLoading(false); }
  }
  async function refresh() {
    const id = ++requestId.current;
    setLoading(true); setError(''); setBalance(null);
    try {
      const response = await fetch(`/api/v1/wallets/${encodeURIComponent(account)}/balance`, { cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message || 'Balance lookup failed.');
      if (body.cluster !== cluster || !/^\d+$/.test(body.lamports) || !/^\d+$/.test(body.slot)) throw new Error('Invalid balance response.');
      if (id === requestId.current) setBalance(body);
    } catch (e) { if (id === requestId.current) setError(e instanceof Error && e.message !== 'Failed to fetch' && !(e instanceof SyntaxError) ? e.message : 'Balance service unavailable. Check that the API is running and try again.'); }
    finally { if (id === requestId.current) setLoading(false); }
  }
  async function disconnect() {
    requestId.current++;
    try { if (wallet && 'standard:disconnect' in wallet.features) await (wallet.features as StandardDisconnectFeature)['standard:disconnect'].disconnect(); }
    catch { setError('Wallet disconnect failed; access may still be authorized in your wallet.'); return; }
    setAccount(''); setWallet(null); setBalance(null); setError('');
  }
  return <section className="panel wallet-panel" aria-labelledby="wallet-title"><div className="kicker">{label.toUpperCase()} · READ ONLY</div><h3 id="wallet-title">Wallet balance</h3><p>Connect a Wallet Standard wallet to view finalized {label} SOL. Connection is not authentication and cannot trade.</p>
    {!account ? <><div className="wallet-actions">{wallets.map((w) => <button key={w.name} disabled={loading} onClick={() => connect(w)}>Connect {w.name}</button>)}</div>{wallets.length === 0 && <p>No {label}-compatible wallet detected. Install a Wallet Standard compatible wallet and enable the matching network.</p>}</> : <><div className="wallet-address">{account}</div><div className="wallet-actions"><button disabled={loading} onClick={refresh}>{loading ? 'Loading…' : 'Refresh balance'}</button><button className="secondary" disabled={loading} onClick={disconnect}>Disconnect</button></div>{balance && <p className="wallet-result"><strong>{sol(balance.lamports)} SOL</strong> · finalized slot {balance.slot}</p>}</>}
    {error && <p className="wallet-error" role="alert">{error}</p>}<p className="wallet-hint">Never enter a seed phrase or private key. {label} · read-only.</p></section>;
}
