'use client';
import { GatedPage } from '../../components/gated-page';

export default function SniperPage() {
  return (
    <GatedPage
      capability="sniper"
      title="Sniper"
      subtitle="Time-bounded entry tooling for newly created Mainnet pairs. This capability carries the highest execution risk on the platform and has the strictest gate."
      requirements={[
        { key: 'impl', label: 'Launch detection implemented', detail: 'Requires a verified new-pair feed with duplicate suppression.', met: false },
        { key: 'test', label: 'Adversarial test suite', detail: 'Honeypot, rug and re-entrancy style scenarios must all be covered.', met: false },
        { key: 'security', label: 'Independent security review', detail: 'Automated spending limits and per-wallet authorisation required.', met: false },
        { key: 'monitor', label: 'Live monitoring & circuit breakers', detail: 'Automatic disable on abnormal failure rates.', met: false },
        { key: 'approve', label: 'Explicit release approval', detail: 'Not requested. The capability stays closed by default.', met: false },
      ]}
    >
      <div />
    </GatedPage>
  );
}
