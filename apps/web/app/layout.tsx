import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = { title: 'VYRO | Solana Mainnet', description: 'A Solana Mainnet trading workspace.' };
export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="en"><body>{children}</body></html>; }
