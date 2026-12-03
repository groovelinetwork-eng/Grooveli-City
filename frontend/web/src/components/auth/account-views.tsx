'use client';

/**
 * Authenticated views built only from real backend data: the session (identity,
 * memberships, roles, verification) and public organisation profiles (names).
 * No statistics, records or notifications are invented; business modules keep
 * their integration-pending states until their own steps.
 */
import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { PERMISSION_LABELS, ROLE_LABELS, type OrgRole } from '@grooveli/frontend-domain';
import { accessFromSession, safeReturnPath, type SessionMembership } from '@grooveli/frontend-domain/api';
import { Badge, Button, Card, InfoNotice, LinkButton, PageHeader } from '@/components/ui/primitives';
import { usePublicOrganization } from '@/lib/api/hooks';
import { useAuth, useSwitchOrganization } from '@/lib/auth/api-auth';
import { authErrorMessage, type AuthFormError } from '@/lib/auth/messages';
import { useCityHref } from '@/lib/city-link';
import { ORG_NAV_SPECS } from '@/components/shell/org-nav';
import { ChangePasswordForm, ResendVerificationButton } from './auth-forms';
import { SignOutButton } from './account-menu';
import { CandidateSummaryCards } from '@/components/applications/api-application-views';
import { CareerSummaryCard } from '@/components/career/api-career-views';
import { NotificationsSummaryCard } from '@/components/assistant/api-assistant-views';
import { OrgWorkspaceOverview } from '@/components/org/api-org-overview';
import { getAccountService } from '@/lib/api/runtime';
import { isApiError } from '@grooveli/frontend-domain/api';

const roleLabel = (r: string) => ROLE_LABELS[r as OrgRole] ?? r;

/** Organisation name from its public profile; the id is shown if the profile can't be loaded. */
export function OrganizationName({ id, withMark }: { id: string; withMark?: boolean }) {
  const org = usePublicOrganization(id);
  const p = org.data?.profile;
  if (!p) return <span>{org.status === 'pending' ? 'Loading…' : `Organisation ${id}`}</span>;
  return (
    <span className="row" style={{ display: 'inline-flex', gap: 8 }}>
      {withMark ? (
        <span aria-hidden="true" className="badge" style={{ background: p.logoColor, color: '#fff' }}>
          {p.logoGlyph}
        </span>
      ) : null}
      {p.name}
    </span>
  );
}

function MembershipRow({ m, active, onSelect, pending }: { m: SessionMembership; active: boolean; onSelect: () => void; pending: boolean }) {
  return (
    <li className="card row-between" style={{ gap: 12 }}>
      <div className="stack" style={{ ['--gap' as string]: '4px' }}>
        <strong>
          <OrganizationName id={m.organizationId} withMark />
        </strong>
        <span className="small muted">{m.roles.map(roleLabel).join(' · ')}</span>
      </div>
      {active ? (
        <Badge tone="success">Current</Badge>
      ) : (
        <Button variant="primary" size="sm" pending={pending} onClick={onSelect} data-testid={`select-org-${m.organizationId}`}>
          Open workspace
        </Button>
      )}
    </li>
  );
}

/** Organisation selection: validated against the session, confirmed by the backend, caches cleaned. */
export function OrganizationPicker() {
  const auth = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeReturnPath(params.get('next'));
  const switchOrg = useSwitchOrganization();
  const [target, setTarget] = useState<string | null>(null);
  const [error, setError] = useState<AuthFormError | null>(null);
  const session = auth.session;
  if (!session) return null;
  const memberships = session.memberships;

  const select = (organizationId: string) => {
    if (switchOrg.isPending) return;
    setTarget(organizationId);
    setError(null);
    switchOrg.mutate(organizationId, {
      onSuccess: () => router.replace(next?.startsWith('/org') ? next : '/org'),
      onError: (e) => setError(authErrorMessage(e, 'switch')),
    });
  };

  return (
    <div className="stack" style={{ ['--gap' as string]: '16px' }}>
      <PageHeader title="Choose an organisation" description={`Signed in as ${session.user.displayName}. Pick the workspace you want to open.`} />
      {memberships.length === 0 ? (
        <InfoNotice>You aren&apos;t a member of any organisation yet. When an organisation invites you, it will appear here.</InfoNotice>
      ) : (
        <ul className="stack" style={{ listStyle: 'none', padding: 0, ['--gap' as string]: '10px' }} aria-label="Your organisations">
          {memberships.map((m) => (
            <MembershipRow key={m.organizationId} m={m} active={session.activeOrganizationId === m.organizationId} pending={switchOrg.isPending && target === m.organizationId} onSelect={() => select(m.organizationId)} />
          ))}
        </ul>
      )}
      {error ? <InfoNotice tone="error">{error.message}</InfoNotice> : null}
      {session.activeOrganizationId && memberships.some((m) => m.organizationId === session.activeOrganizationId) ? (
        <div>
          <LinkButton href="/org">Continue to the current workspace</LinkButton>
        </div>
      ) : null}
      <div className="row-between">
        <p className="small muted">
          Looking for jobs or your own career space? <a href="/app">Go to your personal home</a>.
        </p>
        <SignOutButton variant="ghost" />
      </div>
    </div>
  );
}

/** Personal home (/app) in API mode. */
export function AccountHome() {
  const auth = useAuth();
  const cityHref = useCityHref();
  const session = auth.session;
  if (!session) return null;
  const verified = session.user.emailVerified;
  return (
    <div className="stack" style={{ ['--gap' as string]: '20px' }}>
      <PageHeader title={`Welcome, ${session.user.displayName}`} description="Track your applications, build your skills and find your next opportunity." />
      {verified === false ? (
        <InfoNotice>
          <div className="stack" style={{ ['--gap' as string]: '8px' }}>
            <span>
              <strong>Confirm your email address.</strong> We sent a link to {session.user.email}.
            </span>
            <ResendVerificationButton />
          </div>
        </InfoNotice>
      ) : null}
      {!session.onboardingComplete ? (
        <Card title="Finish setting up">
          <p className="muted small">Set up your candidate profile to get job matches and apply. Organisation setup opens in a later update.</p>
          <div className="row" style={{ marginTop: 12 }}>
            <LinkButton href="/onboarding/candidate" variant="primary">
              Set up my profile
            </LinkButton>
            <LinkButton href="/onboarding/organization">Create an organisation</LinkButton>
          </div>
        </Card>
      ) : null}
      <div className="grid" style={{ ['--min' as string]: '280px' }}>
        <CandidateSummaryCards />
        <CareerSummaryCard />
        <NotificationsSummaryCard />
        <Card title="Your account">
          <dl className="small stack" style={{ ['--gap' as string]: '6px' }}>
            <div>
              <dt className="muted">Name</dt>
              <dd>{session.user.displayName}</dd>
            </div>
            <div>
              <dt className="muted">Email</dt>
              <dd>
                {session.user.email} {verified ? <Badge tone="success">Verified</Badge> : verified === false ? <Badge tone="warning">Not verified</Badge> : null}
              </dd>
            </div>
          </dl>
          <div style={{ marginTop: 12 }}>
            <LinkButton href="/account" size="sm">
              Account &amp; security
            </LinkButton>
          </div>
        </Card>
        <Card title="Organisations">
          {session.memberships.length === 0 ? (
            <p className="small muted">You aren&apos;t a member of any organisation.</p>
          ) : (
            <ul className="small stack" style={{ ['--gap' as string]: '6px' }}>
              {session.memberships.map((m) => (
                <li key={m.organizationId}>
                  <strong>
                    <OrganizationName id={m.organizationId} />
                  </strong>{' '}
                  <span className="muted">· {m.roles.map(roleLabel).join(', ')}</span>
                </li>
              ))}
            </ul>
          )}
          {session.memberships.length ? (
            <div style={{ marginTop: 12 }}>
              <LinkButton href="/select-organization" size="sm" variant="primary">
                Open an organisation workspace
              </LinkButton>
            </div>
          ) : null}
        </Card>
        <Card title="Grooveli City">
          <p className="small muted">Walk the city as yourself. Business panels in the city connect in a later step.</p>
          <div style={{ marginTop: 12 }}>
            <a className="btn btn-sm" href={cityHref}>
              🏙️ Enter the city
            </a>
          </div>
        </Card>
      </div>
    </div>
  );
}

/** Organisation home (/org) in API mode: real roles and what they open; module data stays pending. */
export function OrgHome() {
  const auth = useAuth();
  const access = accessFromSession(auth.session);
  const m = access.activeMembership;
  if (!auth.session || !m) return null;
  const areas = ORG_NAV_SPECS.map((s) => ({ title: s.title, items: s.items.filter((i) => !i.permission || access.permissions.has(i.permission)) })).filter((s) => s.items.length);
  return (
    <div className="stack" style={{ ['--gap' as string]: '20px' }}>
      <header className="page-header">
        <div>
          <div className="row">
            <h1>
              <OrganizationName id={m.organizationId} />
            </h1>
            <Badge tone="primary">{m.roles.map(roleLabel).join(' + ')}</Badge>
          </div>
          <p>Organisation workspace. Recruitment, HR, payroll and engagement are available from the navigation, depending on your role and plan.</p>
        </div>
      </header>
      <OrgWorkspaceOverview />
      <Card title="What you can open">
        <div className="grid" style={{ ['--min' as string]: '220px' }}>
          {areas.map((s) => (
            <div key={s.title} className="stack" style={{ ['--gap' as string]: '6px' }}>
              <strong className="small">{s.title}</strong>
              <ul className="small stack" style={{ ['--gap' as string]: '4px' }}>
                {s.items.map((i) => (
                  <li key={i.href}>
                    <a href={i.href}>
                      <span aria-hidden="true">{i.icon}</span> {i.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Card>
      <Card title="Your permissions here">
        <ul className="small" style={{ columns: 2 }}>
          {[...access.permissions].map((p) => (
            <li key={p}>{PERMISSION_LABELS[p]}</li>
          ))}
        </ul>
        <p className="small muted" style={{ marginTop: 8 }}>
          From your roles in this organisation. Grooveli&apos;s servers check every action; plan limits may still apply to some modules.
        </p>
      </Card>
      {access.memberships.length > 1 ? (
        <div>
          <LinkButton href="/select-organization">Switch organisation</LinkButton>
        </div>
      ) : null}
    </div>
  );
}

/** /account: identity, verification and password change. */
export function AccountSecurity() {
  const auth = useAuth();
  const router = useRouter();
  const session = auth.session;
  const [password, setPassword] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletionUncertain, setDeletionUncertain] = useState(false);
  const deleteLock = useRef(false);
  const exportData = useMutation({
    retry: false,
    mutationFn: ({ userId }: { userId: string }) => {
      if (auth.session?.user.id !== userId) throw new Error('Your session changed. Refresh before requesting account data.');
      return getAccountService().requestExport();
    },
  });
  const deleteAccount = useMutation({
    retry: false,
    mutationFn: ({ userId, password: submittedPassword }: { userId: string; password: string }) => {
      if (auth.session?.user.id !== userId) throw new Error('Your session changed. Refresh before deleting this account.');
      return getAccountService().deleteAccount(submittedPassword);
    },
    onSuccess: async (_result, variables) => {
      if (auth.session?.user.id !== variables.userId) return;
      setPassword('');
      setConfirmDelete(false);
      await auth.clearLocalSession();
      auth.channel.post('signed-out');
      router.replace('/login');
    },
    onError: (error) => {
      if (isApiError(error) && error.outcomeUnknown) setDeletionUncertain(true);
    },
    onSettled: () => { deleteLock.current = false; },
  });
  if (!session) return null;
  return (
    <div className="stack" style={{ ['--gap' as string]: '20px' }}>
      <PageHeader title="Account & security" description={`${session.user.displayName} · ${session.user.email}`} />
      <Card title="Email address">
        {session.user.emailVerified ? (
          <p className="small">
            <Badge tone="success">Verified</Badge> {session.user.email}
          </p>
        ) : (
          <div className="stack">
            <p className="small">
              {session.user.email} <Badge tone="warning">Not verified</Badge>
            </p>
            <ResendVerificationButton />
          </div>
        )}
      </Card>
      <Card title="Change password">
        <ChangePasswordForm />
      </Card>
      <Card title="Your data">
        <p className="small muted">Request the backend-generated export of your account data. The download link is delivered by the backend and is not stored in this browser.</p>
        <Button size="sm" pending={exportData.isPending} onClick={() => exportData.mutate({ userId: session.user.id })}>Request data export</Button>
        {exportData.data && exportData.variables?.userId === session.user.id ? <p className="small" role="status">Export request {exportData.data.status}. Reference: {exportData.data.requestId}</p> : null}
        {exportData.error ? <InfoNotice tone="error">{exportData.error.message}</InfoNotice> : null}
      </Card>
      <Card title="Delete account">
        <p className="small muted">Your account is soft-deleted now and personal data is purged after 30 days. Organisation-owned employment records follow the organisation retention policy. Deletion is unavailable if you are the last organisation admin. This action cannot be undone.</p>
        {!confirmDelete ? <Button variant="danger" onClick={() => setConfirmDelete(true)}>Delete my account…</Button> : <div className="stack">
          <label>Confirm with your password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
          <div className="row"><Button onClick={() => { setConfirmDelete(false); setPassword(''); }}>Cancel</Button><Button variant="danger" pending={deleteAccount.isPending} disabled={!password || deletionUncertain} onClick={() => { if (deleteLock.current || deleteAccount.isPending || deletionUncertain) return; deleteLock.current = true; deleteAccount.mutate({ userId: session.user.id, password }); }}>Permanently delete account</Button></div>
        </div>}
        {deleteAccount.error ? <InfoNotice tone="error">{isApiError(deleteAccount.error) && deleteAccount.error.outcomeUnknown ? 'The deletion result could not be confirmed. The request was not retried. Refresh your session before deciding whether to submit again.' : deleteAccount.error.message}</InfoNotice> : null}
      </Card>
      <div>
        <SignOutButton />
      </div>
    </div>
  );
}
