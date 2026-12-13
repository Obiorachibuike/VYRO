'use client';
import type { ReactNode } from 'react';
import { Lock, ShieldCheck } from 'lucide-react';
import { api, type Capabilities } from '../lib/api';
import { useAsync, Card, CardHead, ErrorState, Skeleton, StatusBadge } from './ui';
import { PageHeader } from './page-kit';

type Requirement = { key: string; label: string; met: boolean; detail: string };

/**
 * Renders a feature's real surface only when its release gate is open.
 *
 * When closed, the page shows the exact acceptance criteria still outstanding
 * rather than a mock dashboard — there is no simulated trading state anywhere.
 */
export function GatedPage({ capability, title, subtitle, requirements, children }: {
  capability: string;
  title: string;
  subtitle: string;
  requirements: Requirement[];
  children: ReactNode;
}) {
  const capabilities = useAsync<Capabilities>(() => api.get('/v1/capabilities'), []);
  const gate = capabilities.state.status === 'success' ? capabilities.state.data.capabilities[capability] : null;
  const open = gate?.enabled === true;

  return (
    <>
      <PageHeader title={title} subtitle={subtitle} action={gate && <StatusBadge tone={open ? 'ok' : 'locked'}>{open ? 'Released' : 'Release-gated'}</StatusBadge>} />
      {capabilities.state.status === 'loading' && <Card><Skeleton rows={5} /></Card>}
      {capabilities.state.status === 'error' && <Card><ErrorState error={capabilities.state.error} onRetry={capabilities.reload} /></Card>}

      {capabilities.state.status === 'success' && !open && (
        <>
          <div className="notice-banner">
            <Lock size={17} style={{ flex: 'none', color: 'var(--amber)', marginTop: 1 }} />
            <div>
              <strong>This capability is implemented but not released.</strong>
              <p>
                VYRO does not ship simulated versions of financial features. Until every gate below is cleared for this deployment,
                the API rejects {capability} operations and this page performs none of them.
              </p>
              {gate && gate.missingReleaseRequirements.length > 0 && (
                <p className="mono tiny" style={{ marginTop: 6 }}>Missing: {gate.missingReleaseRequirements.join(', ')}</p>
              )}
            </div>
          </div>
          <Card>
            <CardHead kicker="ACCEPTANCE" title="Release requirements" subtitle="Each item is verified independently; a passing implementation does not imply a passing review." />
            <div className="card-pad">
              {requirements.map(requirement => (
                <div className="stat-row" key={requirement.key}>
                  <span className="k" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                    <span className={`dot ${requirement.met ? '' : 'amber'}`} style={{ marginTop: 5 }} />
                    <span>{requirement.label}<span className="tiny dim" style={{ display: 'block', marginTop: 2 }}>{requirement.detail}</span></span>
                  </span>
                  <span className="v">{requirement.met ? <StatusBadge tone="ok">Met</StatusBadge> : <StatusBadge tone="warn">Outstanding</StatusBadge>}</span>
                </div>
              ))}
            </div>
          </Card>
        </>
      )}

      {open && (
        <div className="alert success" style={{ marginBottom: 14 }}>
          <ShieldCheck size={15} style={{ flex: 'none' }} />
          <div>This capability passed its release gate for the current deployment. Wallet authorisation is still required for every signed action.</div>
        </div>
      )}
    </>
  );
}
