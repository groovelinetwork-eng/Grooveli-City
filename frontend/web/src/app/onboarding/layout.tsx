'use client';

import { SessionGuard } from '@/components/shell/app-shell';
import { SiteHeader } from '@/components/shell/site-chrome';
import { IntegrationRouteGate } from '@/components/integration/states';
import { AuthBoundary } from '@/components/auth/auth-boundary';
import { config } from '@/lib/config';

export default function OnboardingLayout({ children }: { children: React.ReactNode }) {
  // API mode: signed-in users only; onboarding itself connects in Steps 3 and 5 (pending state).
  if (config.dataMode === 'api') {
    return (
      <AuthBoundary require="session" chrome={<SiteHeader />}>
        <IntegrationRouteGate chrome={<SiteHeader />}>
          <SiteHeader />
          <main id="main" className="container section" style={{ maxWidth: 980 }}>
            {children}
          </main>
        </IntegrationRouteGate>
      </AuthBoundary>
    );
  }
  return (
    <IntegrationRouteGate chrome={<SiteHeader />}>
      <SiteHeader />
      <SessionGuard allow={() => true}>
        <main id="main" className="container section" style={{ maxWidth: 980 }}>
          {children}
        </main>
      </SessionGuard>
    </IntegrationRouteGate>
  );
}
