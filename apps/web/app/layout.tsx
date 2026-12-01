import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = { title: 'VYRO | Devnet terminal', description: 'A Devnet-first Solana trading ecosystem.' };
export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="en"><body>{children}</body></html>; }
