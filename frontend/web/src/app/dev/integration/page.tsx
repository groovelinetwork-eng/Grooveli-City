import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SiteHeader } from '@/components/shell/site-chrome';
import { config } from '@/lib/config';
import { IntegrationHarness } from './harness';

export const metadata: Metadata = { title: 'Integration harness', robots: { index: false, follow: false } };

/**
 * Development-only harness for the Step 1 integration foundation. Exercises
 * representative read-only operations through the real stack (feature hooks →
 * query layer → services/adapters → REST client → same-origin proxy).
 * Returns 404 in production unless NEXT_PUBLIC_ENABLE_INTEGRATION_HARNESS=true.
 */
export default function IntegrationHarnessPage() {
  if (!config.integrationHarness) notFound();
  return (
    <>
      <SiteHeader />
      <main id="main" className="container section">
        <IntegrationHarness />
      </main>
    </>
  );
}
