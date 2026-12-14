'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  BarChart3, Compass, Copy, Crosshair, ExternalLink, Gauge, LayoutDashboard, ListOrdered, Lock,
  Settings, Star, Wallet, Waves, Zap,
} from 'lucide-react';
import { api, type Capabilities } from '../lib/api';
import { shortenAddress } from '../lib/format';
import { useWallet, useWalletDevice } from './wallet-provider';
import { mobileWalletLinks } from '../lib/wallet-browse';
import { Modal, useToast } from './ui';

type NavItem = { href: string; label: string; icon: typeof Compass; capability?: string; section: 'core' | 'trading' | 'ecosystem' };

const NAV: NavItem[] = [
  { href: '/', label: 'Overview', icon: LayoutDashboard, section: 'core' },
  { href: '/discover', label: 'Discover', icon: Compass, section: 'core' },
  { href: '/trade', label: 'Trade', icon: Gauge, capability: 'trading', section: 'core' },
  { href: '/limit-orders', label: 'Limit Orders', icon: ListOrdered, capability: 'limitOrders', section: 'trading' },
  { href: '/sniper', label: 'Sniper', icon: Crosshair, capability: 'sniper', section: 'trading' },
  { href: '/copy-trading', label: 'Copy Trading', icon: Copy, capability: 'copyTrading', section: 'trading' },
  { href: '/portfolio', label: 'Portfolio', icon: Wallet, section: 'core' },
  { href: '/watchlist', label: 'Watchlist', icon: Star, section: 'core' },
  { href: '/launchpad', label: 'Launchpad', icon: Zap, capability: 'tokenLaunch', section: 'ecosystem' },
  { href: '/pools', label: 'Pools', icon: Waves, capability: 'amm', section: 'ecosystem' },
  { href: '/analytics', label: 'Analytics', icon: BarChart3, section: 'core' },
  { href: '/settings', label: 'Settings', icon: Settings, section: 'core' },
];

const SECTION_LABEL: Record<NavItem['section'], string> = { core: 'Workspace', trading: 'Trading', ecosystem: 'Ecosystem' };

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const wallet = useWallet();
  const toast = useToast();
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [showWalletModal, setShowWalletModal] = useState(false);
  const [rpcState, setRpcState] = useState<'checking' | 'verified' | 'unavailable'>('checking');

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      api.get<Capabilities>('/v1/capabilities')
        .then(result => { if (!cancelled) { setCapabilities(result); setRpcState(result.readiness.rpc === 'verified' ? 'verified' : 'unavailable'); } })
        .catch(() => { if (!cancelled) setRpcState('unavailable'); });
    };
    load();
    const timer = setInterval(load, 60_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  useEffect(() => {
    if (wallet.error) {
      toast.push({ tone: 'bad', title: wallet.error.message, body: wallet.error.recovery ?? wallet.error.code });
      wallet.clearError();
    }
  }, [wallet, toast]);

  const current = NAV.find(item => item.href === pathname) ?? NAV[0];
  const enabled = (capability?: string) => capability === undefined || capabilities?.capabilities[capability]?.enabled === true;

  return (
    <div className="app">
      <aside className="sidebar">
        <Link href="/" className="brand"><span className="brandmark"><Zap size={17} fill="currentColor" /></span><span>VYRO<span className="brand-dot">.</span></span></Link>
        {(['core', 'trading', 'ecosystem'] as const).map(section => (
          <div key={section}>
            <div className="nav-section">{SECTION_LABEL[section]}</div>
            {NAV.filter(item => item.section === section).map(item => {
              const Icon = item.icon;
              const active = pathname === item.href;
              const locked = !enabled(item.capability);
              return (
                <Link key={item.href} href={item.href} className={`nav-link ${active ? 'active' : ''} ${locked && item.capability ? 'locked' : ''}`} aria-current={active ? 'page' : undefined}>
                  <Icon size={16} />
                  <span className="nav-label">{item.label}</span>
                  {item.capability && (locked ? <Lock className="nav-badge" size={11} aria-label="Release-gated" /> : <span className="nav-badge green">ON</span>)}
                </Link>
              );
            })}
          </div>
        ))}
        <div className="sidebar-foot">
          <div className="network-pill" style={{ marginBottom: 8 }}>
            <span className={`dot ${rpcState === 'verified' ? '' : rpcState === 'checking' ? 'amber' : 'red'}`} />
            MAINNET BETA
          </div>
          <div>RPC {rpcState === 'verified' ? 'genesis-verified' : rpcState === 'checking' ? 'checking…' : 'unverified'}</div>
          <div style={{ marginTop: 6 }}>Self-custody only. VYRO never requests a seed phrase or private key.</div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="breadcrumb">VYRO <span className="dim">/</span> <strong>{current.label}</strong></div>
          <div className="topbar-actions">
            {capabilities && (
              <span className={`badge ${enabled('trading') ? 'ok' : 'locked'}`}>
                {enabled('trading') ? 'TRADING OPEN' : 'TRADING LOCKED'}
              </span>
            )}
            {wallet.connected ? (
              <>
                {wallet.authenticated
                  ? <span className="badge ok"><span className="dot" /> VERIFIED</span>
                  : <button className="btn sm" onClick={() => void wallet.signIn()} disabled={wallet.auth.status === 'authenticating'}>
                    {wallet.auth.status === 'authenticating' ? `Signing in… (${wallet.auth.step})` : 'Verify ownership'}
                  </button>}
                <button className="btn sm" onClick={() => setShowWalletModal(true)}>
                  <Wallet size={13} /> {shortenAddress(wallet.address ?? '')}
                </button>
              </>
            ) : (
              <button className="btn primary sm" onClick={() => setShowWalletModal(true)}><Wallet size={13} /> Connect wallet</button>
            )}
          </div>
        </header>

        <main className="content">{children}</main>

        <footer className="site-footer">
          <span>VYRO · SOLANA MAINNET BETA ONLY</span>
          <span className="dim">No devnet or testnet fallback. Trading, automation, launchpad and staking remain release-gated until their acceptance criteria and independent review are complete.</span>
        </footer>
      </div>

      {showWalletModal && <WalletModal onClose={() => setShowWalletModal(false)} />}
    </div>
  );
}

function WalletModal({ onClose }: { onClose: () => void }) {
  const wallet = useWallet();
  const device = useWalletDevice();
  const ready = wallet.wallets.length > 0;
  return (
    <Modal title="Wallet" onClose={onClose} labelledBy="wallet-modal-title">
      {!wallet.connected ? (
        <>
          <p className="small muted" style={{ margin: 0 }}>Select a Solana Mainnet wallet. Connecting does not prove ownership — you will be asked to sign a message.</p>
          {ready ? wallet.wallets.map(candidate => (
            <button key={candidate.name} className="wallet-option" onClick={async () => { await wallet.connect(candidate.name); }}>
              <span className="wallet-icon">
                {candidate.icon ? <img src={candidate.icon} alt="" width={24} height={24} /> : <Wallet size={16} />}
              </span>
              <span>
                <strong style={{ display: 'block', fontSize: 13 }}>{candidate.name}</strong>
                <span className="tiny dim">{candidate.chains.length} chains · Wallet Standard</span>
              </span>
              {wallet.connectingTo === candidate.name && <span className="tiny amber" style={{ marginLeft: 'auto' }}>Connecting…</span>}
            </button>
          )) : (
            <div className="alert warn">
              <Lock size={15} style={{ flex: 'none' }} />
              <div>
                <div className="alert-title">No compatible wallet detected</div>
                <div>
                  {device.mobile
                    ? 'Wallets on a phone are apps, not browser extensions, so this browser cannot see one. Open the page inside a wallet instead.'
                    : 'No Wallet Standard wallet is registered in this browser.'}
                </div>
              </div>
            </div>
          )}
          {!ready && device.mobile && device.location && (
            <div className="stack" style={{ gap: 8 }}>
              <div className="kicker">Open this page in a wallet</div>
              {mobileWalletLinks(device.location, device.mobile).filter(link => link.href).map(link => (
                <a key={link.id} className="wallet-option" href={link.href!}>
                  <span className="wallet-icon"><Wallet size={16} /></span>
                  <span>
                    <strong style={{ display: 'block', fontSize: 13 }}>Open in {link.name}</strong>
                    <span className="tiny dim">{link.hint}</span>
                  </span>
                  <ExternalLink size={13} style={{ marginLeft: 'auto', opacity: 0.6 }} />
                </a>
              ))}
              <p className="tiny dim" style={{ margin: 0 }}>
                {device.android
                  ? 'Mobile Wallet Adapter is also active on this device; Android wallets that support it appear in the list above once detected.'
                  : 'If the wallet is not installed, the same link opens its download page. Reopen this page from the wallet’s own browser afterwards.'}
              </p>
            </div>
          )}
          {!ready && !device.mobile && (
            <p className="tiny dim">
              Install a Wallet Standard wallet that supports solana:mainnet, then reload this page. Wallets are
              detected through the Wallet Standard registry in this browser only.
            </p>
          )}
        </>
      ) : (
        <>
          <div className="row between">
            <div>
              <div className="kicker">CONNECTED ACCOUNT</div>
              <div className="mono break" style={{ marginTop: 6 }}>{wallet.address}</div>
            </div>
            {wallet.authenticated ? <span className="badge ok">Verified</span> : <span className="badge warn">Not verified</span>}
          </div>
          <div className="alert info">
            <Lock size={15} style={{ flex: 'none' }} />
            <div>Ownership is verified by signing a message. Signing in creates no transaction and costs no fees.</div>
          </div>
          <div className="row" style={{ gap: 8 }}>
            {!wallet.authenticated && <button className="btn primary" onClick={() => void wallet.signIn()} disabled={wallet.auth.status === 'authenticating'}>{wallet.auth.status === 'authenticating' ? 'Awaiting wallet…' : 'Verify ownership'}</button>}
            <button className="btn danger" onClick={async () => { await wallet.disconnect(); onClose(); }}>Disconnect</button>
            <span className="spacer" />
            <button className="btn ghost" onClick={onClose}>Close</button>
          </div>
        </>
      )}
    </Modal>
  );
}
