'use client';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Wallet } from 'lucide-react';
import { useWallet } from './wallet-provider';
import { EmptyState } from './ui';

export function PageHeader({ title, subtitle, action }: { title: string; subtitle: string; action?: ReactNode }) {
  return (
    <div className="row between wrap" style={{ alignItems: 'flex-start', marginBottom: 18 }}>
      <div>
        <h1 className="page-title">{title}</h1>
        <p className="page-sub" style={{ marginBottom: 0 }}>{subtitle}</p>
      </div>
      {action}
    </div>
  );
}

/**
 * Gates pages that need an address. Connecting is not authenticating, so the
 * copy says exactly what is missing.
 */
export function RequireWallet({ children, title }: { children: ReactNode; title: string }) {
  const wallet = useWallet();
  if (!wallet.connected) {
    return (
      <div className="card" style={{ marginTop: 20 }}>
        <EmptyState
          icon={<Wallet size={18} />}
          title="Connect a wallet to continue"
          description={`${title} reads live Mainnet state for a wallet you control. VYRO never asks for a seed phrase or private key.`}
        />
      </div>
    );
  }
  return <>{children}</>;
}

export function ConnectPrompt({ message }: { message: string }) {
  return (
    <div className="alert info" style={{ marginBottom: 14 }}>
      <Wallet size={15} style={{ flex: 'none' }} />
      <div>{message}</div>
    </div>
  );
}

export function TokenLink({ mint, children }: { mint: string; children: ReactNode }) {
  return <Link href={`/token/${mint}`} className="link">{children}</Link>;
}
