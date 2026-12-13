'use client';
import { GatedPage } from '../../components/gated-page';

export default function LaunchpadPage() {
  return (
    <GatedPage
      capability="tokenLaunch"
      title="Launchpad"
      subtitle="Create and seed a Mainnet token with authority choices made explicit before signing. Launching a token is irreversible."
      requirements={[
        { key: 'impl', label: 'Mint + metadata instruction builder', detail: 'Token-2022 extension matrix and authority policy are specified.', met: false },
        { key: 'test', label: 'Landing & metadata tests', detail: 'On-chain metadata write verification, not just build success.', met: false },
        { key: 'security', label: 'Security & legal review', detail: 'Launch tooling carries compliance obligations.', met: false },
        { key: 'monitor', label: 'Post-launch monitoring', detail: 'Detect mint/freeze authority changes and abnormal supply events.', met: false },
        { key: 'approve', label: 'Release approval', detail: 'Not requested.', met: false },
      ]}
    >
      <div />
    </GatedPage>
  );
}
