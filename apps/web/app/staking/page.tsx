'use client';
import { GatedPage } from '../../components/gated-page';

export default function StakingPage() {
  return (
    <GatedPage
      capability="staking"
      title="Staking"
      subtitle="Delegate SOL to a validator from this interface, with the stake account lifecycle handled explicitly."
      requirements={[
        { key: 'impl', label: 'Stake account lifecycle', detail: 'Create, delegate, deactivate and withdraw instructions.', met: false },
        { key: 'test', label: 'Lifecycle tests', detail: 'State transition coverage including epoch boundaries.', met: false },
        { key: 'security', label: 'Security review', detail: 'Withdraw authority and custodian handling.', met: false },
        { key: 'monitor', label: 'Validator monitoring', detail: 'Performance and commission change detection.', met: false },
        { key: 'approve', label: 'Release approval', detail: 'Not requested.', met: false },
      ]}
    >
      <div />
    </GatedPage>
  );
}
