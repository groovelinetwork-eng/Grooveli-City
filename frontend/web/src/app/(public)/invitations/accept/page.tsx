'use client';

/**
 * Organisation invitation landing (the backend emails `/invitations/accept?token=…`).
 *
 * The token is read once into memory and removed from the address bar; it is
 * never stored, logged or passed through a sign-in redirect — signing in or
 * creating an account happens on this page. Access is granted only after the
 * backend accepts the invitation and the re-read session shows the membership.
 */
import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { isApiError, isPlausibleToken, isUncertainWrite, queryKeys, type SessionState } from '@grooveli/frontend-domain/api';
import { config } from '@/lib/config';
import { useAuth, useSwitchOrganization } from '@/lib/auth/api-auth';
import { getOrganizationService } from '@/lib/api/runtime';
import { usePublicOrganization } from '@/lib/api/hooks';
import { ApiLoginForm, ApiSignupForm } from '@/components/auth/auth-forms';
import { Button, Card, InfoNotice, LinkButton, MockNotice } from '@/components/ui/primitives';

function inviteErrorMessage(e: unknown): string {
  if (!isApiError(e)) return 'Something went wrong. Please try again.';
  if (e.category === 'not-found') return 'This invitation link is invalid or has expired. Ask the organisation to send a new one.';
  if (e.category === 'conflict' || e.category === 'invalid-state' || e.category === 'forbidden') return e.message; // backend explains (e.g. already accepted, other email)
  if (e.category === 'unauthenticated') return 'Please sign in to accept the invitation.';
  return 'The invitation could not be accepted. Please try again.';
}

function JoinedOrganization({ organizationId }: { organizationId: string }) {
  const router = useRouter();
  const org = usePublicOrganization(organizationId);
  const sw = useSwitchOrganization();
  return (
    <Card title="You've joined">
      <p>
        You are now a member of <strong>{org.data?.profile.name ?? 'the organisation'}</strong>.
      </p>
      <div className="row" style={{ marginTop: 12 }}>
        <Button variant="primary" pending={sw.isPending} onClick={() => !sw.isPending && sw.mutate(organizationId, { onSuccess: () => router.push('/org') })}>
          Open the workspace
        </Button>
        <LinkButton href="/app">Go to my dashboard</LinkButton>
      </div>
      {sw.isError ? <InfoNotice tone="error">The workspace couldn&apos;t be opened. Choose it from your organisations instead.</InfoNotice> : null}
    </Card>
  );
}

function ApiInvitationAccept() {
  const params = useSearchParams();
  const auth = useAuth();
  const qc = useQueryClient();
  const [token] = useState(() => {
    const t = params.get('token');
    return t && isPlausibleToken(t) ? t : null;
  });
  const [form, setForm] = useState<'login' | 'signup'>('login');
  const [joined, setJoined] = useState<string | null>(null);
  const inFlight = useRef(false);

  // Remove the token from the address bar and history as soon as it is in memory.
  useEffect(() => {
    if (window.location.search) window.history.replaceState(window.history.state, '', '/invitations/accept');
  }, []);

  const accept = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!token) throw new Error('No invitation');
      const before = new Set((auth.session?.memberships ?? []).map((m) => m.organizationId));
      let failure: unknown = null;
      try {
        await getOrganizationService().acceptInvitation(token);
      } catch (e) {
        if (!isUncertainWrite(e)) throw e;
        failure = e; // reconcile through the session below
      }
      await auth.refresh();
      const session = qc.getQueryData<SessionState>(queryKeys.session('api'));
      const added = session?.status === 'authenticated' ? session.memberships.find((m) => !before.has(m.organizationId)) : undefined;
      if (!added) throw failure ?? new Error('The invitation was accepted, but the membership is not visible yet. Refresh in a moment.');
      return added.organizationId;
    },
    onSuccess: (orgId) => setJoined(orgId),
    onSettled: () => void (inFlight.current = false),
  });

  if (!token) {
    return <InfoNotice tone="error">This invitation link is incomplete or has already been used here. Open the link from your invitation email again.</InfoNotice>;
  }
  if (joined) return <JoinedOrganization organizationId={joined} />;

  return (
    <div className="stack" style={{ maxWidth: 520 }}>
      <header>
        <h1>Join an organisation on Grooveli</h1>
        <p className="muted">You&apos;ve been invited to join an organisation&apos;s workspace. Use the email address the invitation was sent to.</p>
      </header>
      {auth.status === 'authenticated' && auth.session ? (
        <Card>
          <p>
            Signed in as <strong>{auth.session.user.email}</strong>.
          </p>
          {accept.error ? (
            <div style={{ marginTop: 10 }}>
              <InfoNotice tone="error">{accept.error instanceof Error && !isApiError(accept.error) ? accept.error.message : inviteErrorMessage(accept.error)}</InfoNotice>
            </div>
          ) : null}
          <div className="row" style={{ marginTop: 12 }}>
            <Button
              variant="primary"
              pending={accept.isPending}
              onClick={() => {
                if (inFlight.current) return;
                inFlight.current = true;
                accept.mutate();
              }}
            >
              Accept invitation
            </Button>
          </div>
        </Card>
      ) : auth.status === 'loading' ? (
        <p className="muted" role="status">
          Checking your session…
        </p>
      ) : (
        <Card>
          <div className="row" role="tablist" aria-label="Sign in or create an account" style={{ marginBottom: 12 }}>
            <Button size="sm" variant={form === 'login' ? 'primary' : 'ghost'} aria-pressed={form === 'login'} onClick={() => setForm('login')}>
              Sign in
            </Button>
            <Button size="sm" variant={form === 'signup' ? 'primary' : 'ghost'} aria-pressed={form === 'signup'} onClick={() => setForm('signup')}>
              Create an account
            </Button>
          </div>
          {/* Both forms stay on this page, so the invitation is never carried through a redirect. */}
          {form === 'login' ? <ApiLoginForm onAuthenticated={() => undefined} /> : <ApiSignupForm onAuthenticated={() => undefined} />}
        </Card>
      )}
    </div>
  );
}

export default function InvitationAcceptPage() {
  if (config.dataMode !== 'api') {
    return (
      <section className="container section">
        <MockNotice title="Demo mode">Organisation invitations are accepted with a live account. In the demo, switch to an organisation persona instead.</MockNotice>
      </section>
    );
  }
  return (
    <section className="container section">
      <Suspense fallback={null}>
        <ApiInvitationAccept />
      </Suspense>
    </section>
  );
}
