'use client';
import { useEffect, useRef, useState } from 'react';
import { getWallets } from '@wallet-standard/app';
import type { Wallet } from '@wallet-standard/base';
import type { StandardConnectFeature, StandardDisconnectFeature, StandardEventsFeature } from '@wallet-standard/features';

type Tokens = { programs: { program: string; slot: string; unparsed: number; accounts: { address: string; mint: string; amount: string; decimals: number; state: string }[] }[] };
type Balance = { lamports: string; slot: string; cluster: string; commitment: string };
function sol(lamports: string) { const value = BigInt(lamports); return `${value / 1_000_000_000n}.${(value % 1_000_000_000n).toString().padStart(9, '0')}`; }
export default function WalletPanel() {
  const chain = 'solana:mainnet';
  const label = 'Solana Mainnet';
  const [wallets, setWallets] = useState<readonly Wallet[]>([]);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [account, setAccount] = useState('');
  const [tokens, setTokens] = useState<Tokens | null>(null);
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
      if (accounts) { requestId.current++; setLoading(false); setAccount(accounts.find(a => a.chains.includes(chain))?.address ?? ''); setBalance(null); setTokens(null); }
    });
  }, [wallet, chain]);
  async function connect(selected: Wallet) {
    const id = ++requestId.current;
    setError(''); setBalance(null); setTokens(null); setLoading(true);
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
      if (body.cluster !== 'mainnet-beta' || !/^\d+$/.test(body.lamports) || !/^\d+$/.test(body.slot)) throw new Error('Invalid balance response.');
      if (id === requestId.current) setBalance(body);
    } catch (e) { if (id === requestId.current) setError(e instanceof Error && e.message !== 'Failed to fetch' && !(e instanceof SyntaxError) ? e.message : 'Balance service unavailable. Check that the API is running and try again.'); }
    finally { if (id === requestId.current) setLoading(false); }
  }
  async function refreshTokens() {
    const id = ++requestId.current;
    setLoading(true); setError(''); setTokens(null);
    try {
      const response = await fetch(`/api/v1/wallets/${encodeURIComponent(account)}/token-accounts`, { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message || 'Token accounts could not be retrieved.');
      if (data.cluster !== 'mainnet-beta' || data.commitment !== 'finalized' || !Array.isArray(data.programs)) throw new Error('Invalid token account response.');
      if (id === requestId.current) setTokens(data);
    } catch (e) { if (id === requestId.current) setError(e instanceof Error && !(e instanceof SyntaxError) ? e.message : 'Token account service unavailable.'); }
    finally { if (id === requestId.current) setLoading(false); }
  }
  async function disconnect() {
    requestId.current++;
    try { if (wallet && 'standard:disconnect' in wallet.features) await (wallet.features as StandardDisconnectFeature)['standard:disconnect'].disconnect(); }
    catch { setError('Wallet disconnect failed; access may still be authorized in your wallet.'); return; }
    setAccount(''); setWallet(null); setBalance(null); setTokens(null); setError('');
  }
  return <section className="panel wallet-panel" aria-labelledby="wallet-title"><div className="kicker">{label.toUpperCase()} · READ ONLY</div><h3 id="wallet-title">Wallet balance</h3><p>Connect a Wallet Standard wallet to view finalized {label} SOL. Connection is not authentication and cannot trade.</p>
    {!account ? <><div className="wallet-actions">{wallets.map((w) => <button key={w.name} disabled={loading} onClick={() => connect(w)}>Connect {w.name}</button>)}</div>{wallets.length === 0 && <p>No {label}-compatible wallet detected. Install a Wallet Standard compatible wallet and enable the matching network.</p>}</> : <><div className="wallet-address">{account}</div><div className="wallet-actions"><button disabled={loading} onClick={refresh}>{loading ? 'Loading…' : 'Refresh balance'}</button><button className="secondary" disabled={loading} onClick={refreshTokens}>Load token accounts</button><button className="secondary" disabled={loading} onClick={disconnect}>Disconnect</button></div>{balance && <p className="wallet-result"><strong>{sol(balance.lamports)} SOL</strong> · finalized slot {balance.slot}</p>}</>}
    {tokens && <div className="token-list"><h4>Token accounts · finalized</h4>{tokens.programs.map(group => <div key={group.program}><p>Program: {group.program} · slot {group.slot}</p>{group.accounts.length === 0 && <p>No parsed token accounts.</p>}{group.accounts.map(item => <div key={item.address} className="token-account"><strong>Mint: {item.mint}</strong><span>Raw amount: {item.amount} · decimals: {item.decimals} · {item.state}</span><span>Account: {item.address}</span></div>)}{group.unparsed > 0 && <p>{group.unparsed} account(s) could not be parsed by the RPC and are not shown.</p>}</div>)}</div>}
    {error && <p className="wallet-error" role="alert">{error}</p>}<p className="wallet-hint">Never enter a seed phrase or private key. {label} · read-only.</p></section>;
}
