'use client';
import { GatedPage } from '../../components/gated-page';

export default function CopyTradingPage() {
  return (
    <GatedPage
      capability="copyTrading"
      title="Copy Trading"
      subtitle="Mirror the swaps of wallets you choose, at a size you cap, with your own wallet authorising every execution."
      requirements={[
        { key: 'impl', label: 'Follower sizing engine', detail: 'Deterministic sizing in exact integer amounts; no floating-point quantities.', met: false },
        { key: 'test', label: 'Replay & divergence tests', detail: 'Slippage, partial fill and source-wallet failure scenarios.', met: false },
        { key: 'security', label: 'Security review', detail: 'A followed wallet must never be able to move more than the configured cap.', met: false },
        { key: 'monitor', label: 'Monitoring', detail: 'Latency and divergence alerts before release.', met: false },
        { key: 'approve', label: 'Release approval', detail: 'Not requested.', met: false },
      ]}
    >
      <div />
    </GatedPage>
  );
}
