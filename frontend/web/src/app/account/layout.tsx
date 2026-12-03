'use client';

import { SiteHeader } from '@/components/shell/site-chrome';
import { AuthBoundary } from '@/components/auth/auth-boundary';
import { config } from '@/lib/config';

/** Signed-in area (API mode). Mock mode shows the page's demo notice. */
export default function Layout({ children }: { children: React.ReactNode }) {
  const content = (
    <main id="main" className="container section" style={{ maxWidth: 760 }}>
      {children}
    </main>
  );
  if (config.dataMode !== 'api') {
    return (
      <>
        <SiteHeader />
        {content}
      </>
    );
  }
  return (
    <AuthBoundary require="session" chrome={<SiteHeader />}>
      <SiteHeader />
      {content}
    </AuthBoundary>
  );
}
