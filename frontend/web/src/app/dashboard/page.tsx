'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { getPersona } from '@grooveli/frontend-domain';
import { useDemoStore, useHydrated } from '@/lib/store/store';
import { LoadingState } from '@/components/ui/primitives';
import { homePathFor } from '@grooveli/frontend-domain/api';
import { AuthBoundary } from '@/components/auth/auth-boundary';
import { useAuth } from '@/lib/auth/api-auth';
import { SiteHeader } from '@/components/shell/site-chrome';
import { config } from '@/lib/config';

/** Legacy scaffold route kept for compatibility; forwards to the persona's home. */
function DashboardRedirect() {
  const router = useRouter();
  const hydrated = useHydrated();
  const session = useDemoStore((s) => s.session);
  useEffect(() => {
    if (!hydrated) return;
    router.replace(session ? getPersona(session.personaId)?.home ?? '/app' : '/login');
  }, [hydrated, session, router]);
  return (
    <main id="main" className="container section">
      <LoadingState label="Opening your workspace" />
    </main>
  );
}

/** API mode: forwards to the home that matches the real session (never the demo persona). */
function ApiDashboardRedirect() {
  const auth = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (auth.session) router.replace(homePathFor(auth.session));
  }, [auth.session, router]);
  return (
    <main id="main" className="container section">
      <LoadingState label="Opening your workspace" />
    </main>
  );
}

export default function DashboardPage() {
  if (config.dataMode === 'api') {
    return (
      <AuthBoundary require="session" chrome={<SiteHeader />}>
        <ApiDashboardRedirect />
      </AuthBoundary>
    );
  }
  return <DashboardRedirect />;
}
