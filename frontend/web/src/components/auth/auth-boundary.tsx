'use client';

/**
 * Application boundary for protected areas (API mode). Decides from the
 * authoritative session — never from cookie presence or the demo persona:
 *
 *   loading      → skeleton (with a "waking up" note during cold starts)
 *   unavailable  → "can't confirm your session" + retry (NOT a sign-in redirect)
 *   error        → verification failed + retry + reference
 *   anonymous    → replace() to /login?next=… (no protected content is rendered)
 *   expired      → "your session has ended" + sign in (returns here)
 *   organisation context missing → /select-organization?next=…
 *
 * UX only: the backend authorises every request.
 */
import { useEffect, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { PERMISSION_LABELS } from '@grooveli/frontend-domain';
import { decideRoute, safeReturnPath } from '@grooveli/frontend-domain/api';
import { ErrorState, InfoNotice, LinkButton, LoadingState } from '@/components/ui/primitives';
import { useAuth } from '@/lib/auth/api-auth';
import { routeRequirement } from '@/lib/auth/route-access';

function currentPath(pathname: string): string {
  const search = typeof window === 'undefined' ? '' : window.location.search;
  return safeReturnPath(`${pathname}${search}`) ?? pathname;
}

function Frame({ chrome, children }: { chrome?: ReactNode; children: ReactNode }) {
  return (
    <>
      {chrome}
      <main id="main" className="container section stack" style={{ maxWidth: 720 }}>
        {children}
      </main>
    </>
  );
}

export function AuthBoundary({ require, chrome, children }: { require: 'session' | 'organization'; chrome?: ReactNode; children: ReactNode }) {
  const auth = useAuth();
  const router = useRouter();
  const pathname = usePathname() ?? '/';
  const decision = auth.status === 'authenticated' ? decideRoute({ auth: require }, auth.session) : null;

  useEffect(() => {
    const next = encodeURIComponent(currentPath(pathname));
    if (auth.status === 'anonymous' && !auth.signOutIntent) router.replace(`/login?next=${next}`);
    else if (decision?.kind === 'select-organization') router.replace(`/select-organization?next=${next}`);
  }, [auth.status, auth.signOutIntent, decision?.kind, pathname, router]);

  // Signed out on purpose (here or in another tab): an explicit state, not a redirect spinner that never redirects.
  if (auth.status === 'anonymous' && auth.signOutIntent && !auth.logoutPending) {
    return (
      <Frame chrome={chrome}>
        <h1>You&apos;re signed out</h1>
        <p className="muted">Private information from your account is no longer shown on this device.</p>
        {auth.error ? <p className="small">{auth.error.message}</p> : null}
        <div>
          <LinkButton href={`/login?next=${encodeURIComponent(currentPath(pathname))}`} variant="primary">
            Sign in
          </LinkButton>
        </div>
      </Frame>
    );
  }
  if (auth.status === 'loading' || auth.status === 'revalidating' || auth.status === 'anonymous' || decision?.kind === 'select-organization') {
    return (
      <Frame chrome={chrome}>
        {auth.slow ? (
          <InfoNotice>
            <strong>Waking up the Grooveli server…</strong> The first request after a quiet period can take up to a minute.
          </InfoNotice>
        ) : null}
        <LoadingState label={auth.status === 'anonymous' ? 'Redirecting to sign in' : decision ? 'Opening organisation selection' : 'Checking your session'} />
      </Frame>
    );
  }
  if (auth.status === 'unavailable') {
    return (
      <Frame chrome={chrome}>
        <ErrorState title="We can't confirm your session right now" retry={() => void auth.refresh()}>
          <p className="small">Grooveli could not be reached, so we don&apos;t know yet whether you are signed in. Nothing has been signed out.</p>
          {auth.error?.requestId ? <p className="small muted">Reference: {auth.error.requestId}</p> : null}
        </ErrorState>
      </Frame>
    );
  }
  if (auth.status === 'error') {
    return (
      <Frame chrome={chrome}>
        <ErrorState title="Session check failed" retry={() => void auth.refresh()}>
          <p className="small">{auth.error?.message ?? 'We could not verify your session.'}</p>
          {auth.error?.requestId ? <p className="small muted">Reference: {auth.error.requestId}</p> : null}
        </ErrorState>
      </Frame>
    );
  }
  if (auth.status === 'expired') {
    return (
      <Frame chrome={chrome}>
        <h1>Your session has ended</h1>
        <p className="muted">For your security you have been signed out. Sign in again to continue where you left off.</p>
        <div>
          <LinkButton href={`/login?next=${encodeURIComponent(currentPath(pathname))}`} variant="primary">
            Sign in again
          </LinkButton>
        </div>
      </Frame>
    );
  }
  if (decision?.kind === 'no-organization') {
    return (
      <Frame chrome={chrome}>
        <h1>This area is for organisation members</h1>
        <p className="muted">Your account isn&apos;t a member of any organisation yet. When an organisation invites you, its workspace will appear here.</p>
        <div className="row">
          <LinkButton href="/app" variant="primary">
            Go to my Grooveli home
          </LinkButton>
        </div>
      </Frame>
    );
  }
  return <>{children}</>;
}

/** Permission gate inside the organisation shell (navigation stays visible). */
export function RouteAccessGate({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const pathname = usePathname() ?? '/';
  const requirement = routeRequirement(pathname);
  if (!requirement) return <>{children}</>;
  const decision = decideRoute(requirement, auth.session);
  if (decision.kind === 'forbidden') {
    return (
      <div className="stack" role="alert">
        <h1>You don&apos;t have access to this page</h1>
        <p className="muted">
          It requires the <strong>{PERMISSION_LABELS[decision.permission]}</strong> permission in this organisation. Ask an organisation admin if you need it.
        </p>
        <div>
          <LinkButton href="/org">Back to the organisation home</LinkButton>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
