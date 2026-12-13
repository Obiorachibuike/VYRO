import type { Metadata } from 'next';
import './globals.css';
import { WalletProvider } from '../components/wallet-provider';
import { Shell } from '../components/shell';
import { ToastProvider } from '../components/ui';

export const metadata: Metadata = {
  title: 'VYRO · Solana Mainnet Trading Terminal',
  description: 'Wallet-verified portfolio, token intelligence and gated Solana Mainnet trading workspace.',
};

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <ToastProvider>
          <WalletProvider>
            <Shell>{children}</Shell>
          </WalletProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
