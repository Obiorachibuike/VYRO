'use client';
import { GatedPage } from '../../components/gated-page';

export default function LimitOrdersPage() {
  return (
    <GatedPage
      capability="limitOrders"
      title="Limit Orders"
      subtitle="Resting orders that execute only when a provider quote crosses your price, with the same simulation, wallet-authorisation and reconciliation path as a manual swap."
      requirements={[
        { key: 'impl', label: 'Order lifecycle implemented', detail: 'Creation, trigger evaluation, cancellation and expiry are modelled server-side.', met: true },
        { key: 'test', label: 'Automated tests passing', detail: 'Unit tests cover ordering and validation; end-to-end lifecycle tests are outstanding.', met: false },
        { key: 'security', label: 'Independent security review', detail: 'Trigger evaluation must not become an authorisation bypass.', met: false },
        { key: 'monitor', label: 'Executor monitoring & alerting', detail: 'No executor runs until alerting and kill-switch verification exist.', met: false },
        { key: 'approve', label: 'Release approval recorded', detail: 'Product and security sign-off for this deployment.', met: false },
      ]}
    >
      <div />
    </GatedPage>
  );
}
