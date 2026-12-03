'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ROLE_LABELS, type OrgRole } from '@grooveli/frontend-domain';
import { accessFromSession } from '@grooveli/frontend-domain/api';
import { useAuth, useLogout, useSwitchOrganization } from '@/lib/auth/api-auth';
import { usePublicOrganization } from '@/lib/api/hooks';
import { OrganizationName } from './account-views';

/** Topbar organisation switcher (API mode): real memberships, backend-confirmed switch. */
export function ApiOrgSwitcher() {
  const auth = useAuth();
  const router = useRouter();
  const switchOrg = useSwitchOrganization();
  const memberships = auth.session?.memberships ?? [];
  if (memberships.length < 2) return null;
  return (
    <label className="row small">
      <span className="sr-only">Active organisation</span>
      <select
        className="select"
        style={{ minHeight: 34, width: 'auto' }}
        value={auth.session?.activeOrganizationId ?? ''}
        disabled={switchOrg.isPending}
        aria-busy={switchOrg.isPending || undefined}
        onChange={(e) => {
          const id = e.target.value;
          if (!id || switchOrg.isPending) return;
          switchOrg.mutate(id, { onSuccess: () => router.replace('/org'), onError: () => router.replace('/select-organization') });
        }}
        aria-label="Switch organisation"
      >
        {auth.session?.activeOrganizationId ? null : <option value="">Choose…</option>}
        {memberships.map((m) => (
          <OrgOption key={m.organizationId} id={m.organizationId} />
        ))}
      </select>
    </label>
  );
}

/** Option text must be plain text, so the organisation name is resolved here. */
function OrgOption({ id }: { id: string }) {
  const org = usePublicOrganization(id);
  return <option value={id}>{org.data?.profile.name ?? id}</option>;
}

/** Verified sign-out (API mode): server session ended and re-checked; local private data always cleared. */
export function SignOutButton({ variant = 'danger' }: { variant?: 'danger' | 'ghost' }) {
  const auth = useAuth();
  const logout = useLogout();
  // The provider owns single flight; its flag survives the private mutation-cache purge that logout performs.
  const pending = auth.logoutPending || logout.isPending;
  return (
    <button
      type="button"
      className={`btn btn-sm btn-${variant}`}
      disabled={pending}
      aria-busy={pending || undefined}
      onClick={() => {
        if (pending) return;
        logout.mutate(undefined);
      }}
      data-testid="sign-out"
    >
      {pending ? 'Signing out…' : 'Sign out'}
    </button>
  );
}

/** Account menu (API mode): identity, account security, organisation choice, verified sign-out. */
export function ApiAccountMenu() {
  const auth = useAuth();
  const session = auth.session;
  const access = accessFromSession(session);
  const roles = access.roles.map((r) => ROLE_LABELS[r as OrgRole] ?? r).join(' + ');
  return (
    <details style={{ position: 'relative' }}>
      <summary className="btn btn-sm" style={{ listStyle: 'none' }} data-testid="account-menu">
        {session ? `${session.user.displayName}${roles ? ` · ${roles}` : ''}` : 'Account'}
      </summary>
      <div className="card" style={{ position: 'absolute', right: 0, top: 44, zIndex: 30, width: 260 }}>
        <div className="stack" style={{ ['--gap' as string]: '6px' }}>
          {session ? <span className="small muted">{session.user.email}</span> : null}
          {access.activeMembership ? (
            <span className="small">
              In <OrganizationName id={access.activeMembership.organizationId} />
            </span>
          ) : null}
          <Link href="/app">My Grooveli home</Link>
          <Link href="/account">Account &amp; security</Link>
          {access.memberships.length ? <Link href="/select-organization">Switch organisation</Link> : null}
          <SignOutButton />
        </div>
      </div>
    </details>
  );
}
