'use client';
import { GatedPage } from '../../components/gated-page';

export default function PoolsPage() {
  return (
    <GatedPage
      capability="amm"
      title="Pools"
      subtitle="Provide and withdraw liquidity on Mainnet AMMs. Impermanent loss and pool-specific risk are not modelled yet."
      requirements={[
        { key: 'impl', label: 'Position accounting', detail: 'Tick/range accounting for concentrated liquidity is not implemented.', met: false },
        { key: 'test', label: 'Invariant tests', detail: 'Pool maths must be property-tested before any deposit is signed.', met: false },
        { key: 'security', label: 'Security review', detail: 'Withdrawal authorisation and emergency exit paths.', met: false },
        { key: 'monitor', label: 'Monitoring', detail: 'Position value and out-of-range alerts.', met: false },
        { key: 'approve', label: 'Release approval', detail: 'Not requested.', met: false },
      ]}
    >
      <div />
    </GatedPage>
  );
}
