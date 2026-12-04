'use client';

/**
 * One organisation "source" for the existing org pages, so the same UI runs on
 * the demo store (mock mode) or the backend (API mode). The mode is fixed at
 * build time, so the hook choice is stable.
 *
 * API mode: the active organisation and roles come only from the backend
 * session (Step 2 context — no second store). Workspace data is keyed by user
 * AND organisation and epoch-guarded, so another organisation's data can never
 * render after a switch. Writes are sent once (a re-entrant call is ignored),
 * never retried, and followed by a re-read of the affected data; role and
 * status changes also re-read the session.
 */
import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import type { Department, OfficeLocation, OrganizationPrivateWorkspace, OrganizationPublicProfile, OrgRole, SubscriptionTier } from '@grooveli/frontend-domain';
import {
  accessFromSession,
  isUncertainWrite,
  organizationProfilePatch,
  orgQueries,
  queryKeys,
  validateOrganizationInput,
  validateProfileFields,
  type ApiWorkspace,
  type MemberSearch,
  type OrganizationCreateInput,
  type SessionState,
} from '@grooveli/frontend-domain/api';
import { config } from '@/lib/config';
import { useActiveOrg, useRoles } from '@/lib/store/selectors';
import { getService } from '@/lib/services';
import { useAuth, useOptionalAuth } from '@/lib/auth/api-auth';
import { usePublicOrganization } from '@/lib/api/hooks';
import { getOrganizationService } from '@/lib/api/runtime';

export interface OrgOps {
  updateProfile(patch: Partial<OrganizationPublicProfile>): Promise<void>;
  invite(email: string, roles: OrgRole[]): Promise<void>;
  revokeInvite(invitationId: string): Promise<void>;
  setMemberRoles(memberId: string, roles: OrgRole[]): Promise<void>;
  setMemberStatus(memberId: string, status: 'active' | 'suspended'): Promise<void>;
  addDepartment(dep: Omit<Department, 'id'>): Promise<void>;
  addLocation(loc: Omit<OfficeLocation, 'id'>): Promise<void>;
  setTier(tier: SubscriptionTier): Promise<void>;
  /** API only (no demo equivalent). */
  updateDepartment?(id: string, dep: Omit<Department, 'id'>): Promise<void>;
  deleteDepartment?(id: string): Promise<void>;
  updateLocation?(id: string, loc: Omit<OfficeLocation, 'id'>): Promise<void>;
  deleteLocation?(id: string): Promise<void>;
}

export interface OrgSource {
  mode: 'mock' | 'api';
  orgId: string | null;
  organization: OrganizationPublicProfile | null;
  workspace: OrganizationPrivateWorkspace | ApiWorkspace | null;
  /** API mode: the workspace query, for loading/error/permission states. */
  query?: UseQueryResult<unknown>;
  roles: OrgRole[];
  ops: OrgOps;
}

function useMockOrgSource(): OrgSource {
  const { organization, workspace } = useActiveOrg();
  const roles = useRoles();
  const svc = getService().organizations;
  const id = organization?.id ?? '';
  return {
    mode: 'mock',
    orgId: organization?.id ?? null,
    organization,
    workspace,
    roles,
    ops: {
      updateProfile: (p) => svc.updateProfile(id, p),
      invite: (e, r) => svc.invite(id, e, r),
      revokeInvite: (i) => svc.revokeInvite(id, i),
      setMemberRoles: (m, r) => svc.setMemberRoles(id, m, r),
      setMemberStatus: (m, s) => svc.setMemberStatus(id, m, s),
      addDepartment: (d) => svc.addDepartment(id, d),
      addLocation: (l) => svc.addLocation(id, l),
      setTier: (t) => svc.setTier(id, t),
    },
  };
}

function useApiOrgSource(): OrgSource {
  const auth = useAuth();
  const qc = useQueryClient();
  const access = accessFromSession(auth.session);
  const userId = auth.session?.user.id ?? '';
  const orgId = access.activeMembership?.organizationId ?? null;
  const svc = getOrganizationService();
  const q = orgQueries.workspace(svc, userId, orgId ?? '');
  const query = useQuery({ ...q, queryKey: [...q.queryKey], queryFn: auth.epoch.guard(q.queryFn), enabled: !!userId && !!orgId });
  const publicOrg = usePublicOrganization(orgId);
  const busy = useRef(new Set<string>());
  // A 403 here usually means the membership was removed or suspended: re-read the session once per error.
  const forbidden = query.error && (query.error as { category?: string }).category === 'forbidden' ? query.errorUpdatedAt : 0;
  useEffect(() => {
    if (forbidden) void auth.refresh();
  }, [forbidden]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Sends once per action key; afterwards re-reads this organisation's data (and the session when asked). */
  const write = async (key: string, fn: (id: string) => Promise<unknown>, opts: { session?: boolean; publicProfile?: boolean } = {}) => {
    if (!orgId) throw new Error('No organisation selected.');
    if (busy.current.has(key)) return;
    busy.current.add(key);
    try {
      await fn(orgId);
    } finally {
      busy.current.delete(key);
      await qc.invalidateQueries({ queryKey: queryKeys.org('api', userId, orgId, '').slice(0, 5) });
      if (opts.publicProfile) await qc.invalidateQueries({ predicate: (x) => x.queryKey.includes('public') && x.queryKey.includes(orgId) });
      if (opts.session) await auth.refresh();
    }
  };

  const organization = publicOrg.data?.profile ?? null;
  return {
    mode: 'api',
    orgId,
    organization,
    workspace: query.data && query.data.organizationId === orgId ? query.data : null, // never another org's data
    query,
    roles: [...access.roles] as OrgRole[],
    ops: {
      async updateProfile(p) {
        const patch = organizationProfilePatch(organization ?? {}, p);
        if (Object.keys(patch).length === 0) return;
        const problem = validateProfileFields(patch);
        if (problem) throw new Error(problem);
        await write('profile', (id) => svc.updateProfile(id, patch), { publicProfile: true });
      },
      invite: (email, roles) => write(`invite:${email}`, (id) => svc.invite(id, email, roles)),
      revokeInvite: (i) => write(`revoke:${i}`, (id) => svc.revokeInvitation(id, i)),
      setMemberRoles: (m, r) => write(`roles:${m}`, (id) => svc.setMemberRoles(id, m, r), { session: true }),
      setMemberStatus: (m, s) => write(`status:${m}`, (id) => svc.setMemberStatus(id, m, s), { session: true }),
      addDepartment: (d) => write('dept:new', (id) => svc.createDepartment(id, { name: d.name.trim(), responsibilities: d.responsibilities, headEmployeeId: d.headEmployeeId ?? null, locationId: d.locationId ?? null })),
      updateDepartment: (dep, d) => write(`dept:${dep}`, (id) => svc.updateDepartment(id, dep, { name: d.name.trim(), responsibilities: d.responsibilities, headEmployeeId: d.headEmployeeId ?? null, locationId: d.locationId ?? null })),
      deleteDepartment: (dep) => write(`dept-del:${dep}`, (id) => svc.deleteDepartment(id, dep)),
      addLocation: (l) => write('loc:new', (id) => svc.createLocation(id, { name: l.name.trim(), city: l.city, address: l.address, headcountCapacity: l.headcountCapacity })),
      updateLocation: (loc, l) => write(`loc:${loc}`, (id) => svc.updateLocation(id, loc, { name: l.name.trim(), city: l.city, address: l.address, headcountCapacity: l.headcountCapacity })),
      deleteLocation: (loc) => write(`loc-del:${loc}`, (id) => svc.deleteLocation(id, loc)),
      setTier: (t) => write('tier', (id) => svc.setSubscription(id, t), { session: true }),
    },
  };
}

export const useOrgSource: () => OrgSource = config.dataMode === 'api' ? useApiOrgSource : useMockOrgSource;

/** Subscription (API mode): tier and enabled modules from the backend. */
export function useApiSubscription(enabled = true) {
  const auth = useAuth();
  const userId = auth.session?.user.id ?? '';
  const orgId = accessFromSession(auth.session).activeMembership?.organizationId ?? '';
  const q = orgQueries.subscription(getOrganizationService(), userId, orgId);
  return useQuery({ ...q, queryKey: [...q.queryKey], queryFn: auth.epoch.guard(q.queryFn), enabled: !!userId && !!orgId && enabled });
}

/**
 * Organisation creation (API mode). One Idempotency-Key per attempt (reused for
 * a manual retry after an uncertain outcome), a re-entrant call is ignored, and
 * the result is confirmed only when the re-read session lists the caller as an
 * org-admin of the new organisation. Uncertain outcomes are reconciled the
 * same way (a new org-admin membership that wasn't there before).
 */
export function useCreateOrganization() {
  // Optional: the onboarding page also renders in mock mode, where there is no API auth provider.
  const auth = useOptionalAuth();
  const qc = useQueryClient();
  const key = useRef<string | null>(null);
  const inFlight = useRef(false);
  return async (input: OrganizationCreateInput): Promise<{ organizationId: string }> => {
    if (inFlight.current) throw new Error('Your organisation is already being created.');
    const problem = validateOrganizationInput(input);
    if (problem) throw new Error(problem);
    inFlight.current = true;
    if (!auth) throw new Error('Organisation creation needs a signed-in API session.');
    const before = new Set((auth.session?.memberships ?? []).map((m) => m.organizationId));
    key.current ??= globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
    try {
      let organizationId: string | null = null;
      try {
        organizationId = (await getOrganizationService().create(input, { idempotencyKey: key.current })).organizationId;
      } catch (e) {
        if (!isUncertainWrite(e)) {
          key.current = null;
          throw e;
        }
      }
      await auth.refresh(); // re-reads the authoritative session
      const session = qc.getQueryData<SessionState>(queryKeys.session('api'));
      const memberships = session?.status === 'authenticated' ? session.memberships : [];
      const confirmed = organizationId
        ? memberships.find((m) => m.organizationId === organizationId && m.roles.includes('org-admin'))
        : memberships.find((m) => !before.has(m.organizationId) && m.roles.includes('org-admin'));
      if (!confirmed) {
        throw new Error(organizationId ? 'Your organisation was created, but your access is not confirmed yet. Refresh in a moment.' : "We couldn't confirm whether your organisation was created. Check your organisations before trying again.");
      }
      key.current = null;
      return { organizationId: confirmed.organizationId };
    } finally {
      inFlight.current = false;
    }
  };
}

/** Members (API mode): the paginated, filterable backend list for this organisation. */
export function useApiMembers(search: MemberSearch, enabled = true) {
  // Called unconditionally by the members page, which also renders in mock mode: no API service or auth is touched there.
  const auth = useOptionalAuth();
  const api = config.dataMode === 'api' && !!auth;
  const userId = auth?.session?.user.id ?? '';
  const orgId = accessFromSession(auth?.session).activeMembership?.organizationId ?? '';
  return useQuery({
    queryKey: [...queryKeys.org(api ? 'api' : 'mock', userId, orgId, 'members', search)],
    queryFn: ({ signal }: { signal: AbortSignal }) => {
      const q = orgQueries.members(getOrganizationService(), userId, orgId, search);
      return auth!.epoch.guard(q.queryFn)({ signal });
    },
    staleTime: 30_000,
    enabled: api && !!userId && !!orgId && enabled,
  });
}

/** Dashboard counts (API mode) — only what the backend reports. */
export function useApiOrgDashboard() {
  const auth = useAuth();
  const userId = auth.session?.user.id ?? '';
  const orgId = accessFromSession(auth.session).activeMembership?.organizationId ?? '';
  const q = orgQueries.dashboard(getOrganizationService(), userId, orgId);
  return useQuery({ ...q, queryKey: [...q.queryKey], queryFn: auth.epoch.guard(q.queryFn), enabled: !!userId && !!orgId });
}
