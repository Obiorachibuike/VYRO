'use client';
import { useEffect, useState } from 'react';
export default function NetworkStatus() {
  const [status, setStatus] = useState('Checking Mainnet RPC…');
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/v1/network', { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        const data = await response.json();
        if (!response.ok || data.cluster !== 'mainnet-beta' || data.rpc !== 'connected') throw new Error();
        setStatus('Solana Mainnet RPC verified');
      }).catch(() => { if (!controller.signal.aborted) setStatus('Mainnet RPC unavailable or API not configured'); });
    return () => controller.abort();
  }, []);
  return <p className="network-status" role="status">{status}</p>;
}
