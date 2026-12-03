/**
 * Organisation management (signed-in, API mode): onboarding, the private
 * workspace, public profile, members, invitations, departments, locations,
 * subscription and dashboard counts.
 *
 * - Every organisation call names the organisation explicitly; the backend
 *   checks membership and permission on each request (the frontend's role
 *   view is a usability aid only).
 * - Writes are sent once and never retried. Organisation creation carries an
 *   Idempotency-Key; uncertain outcomes are reconciled by re-reading the session.
 * - Profile updates send only changed, documented fields.
 */
import type {
  Department,
  Invitation,
  OfficeLocation,
  OrganizationPrivateWorkspace,
  OrganizationPublicProfile,
  OrgMember,
  OrgRole,
  SubscriptionTier,
} from '../types';
import type { OrgModule } from '../permissions';
import type { ApiClient } from './client';
import { adaptPage } from './adapters';
import { contractViolation } from './errors';
import { queryKeys, STALE_TIME } from './query';
import type { ApiSchemas, CallOptions, Paginated } from './types';

type Call = Pick<CallOptions, 'signal'>;
export type OrganizationCreateInput = ApiSchemas['OrganizationInput'];
export type OrganizationProfilePatch = ApiSchemas['OrganizationProfilePatch'];
export type WorkspacePatch = ApiSchemas['WorkspacePatch'];
export type DepartmentInput = ApiSchemas['DepartmentInput'];
export type LocationInput = ApiSchemas['OfficeLocationInput'];
export interface MemberSearch {
  page?: number;
  pageSize?: number;
  status?: OrgMember['status'];
  q?: string;
}
export interface SubscriptionInfo {
  tier: SubscriptionTier;
  modules: OrgModule[];
}
export interface OrgDashboardCounts {
  openVacancies: number;
  pendingLeave: number;
  reviewsDue: number;
  setupChecklist: Record<string, boolean>;
}
/** The API's invitation can also be `expired`. */
export type ApiInvitation = Omit<Invitation, 'status'> & { status: Invitation['status'] | 'expired' };
export type ApiWorkspace = Omit<OrganizationPrivateWorkspace, 'invitations'> & { invitations: ApiInvitation[] };

export const ORG_ROLES: readonly OrgRole[] = ['org-admin', 'hr-manager', 'recruiter', 'payroll-officer', 'manager', 'employee'];

// ── validation (mirrors the backend's documented rules) ───────────────────
const HEX = /^#[0-9A-Fa-f]{6}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function validateWebsite(url: string): string | null {
  if (!url.trim()) return null;
  try {
    const u = new URL(url.trim());
    return /^https?:$/.test(u.protocol) && url.length <= 300 ? null : 'Use a full http(s) address, e.g. https://example.com';
  } catch {
    return 'Use a full http(s) address, e.g. https://example.com';
  }
}
export function validateProfileFields(p: Partial<OrganizationProfilePatch>): string | null {
  if (p.name !== undefined && (!p.name.trim() || p.name.trim().length > 100)) return 'Enter an organisation name (up to 100 characters).';
  if (p.logoColor !== undefined && !HEX.test(p.logoColor)) return 'Choose a brand colour in #RRGGBB format.';
  if (p.logoGlyph !== undefined && p.logoGlyph.trim().length > 4) return 'The logo initials can be up to 4 characters.';
  if (p.tagline !== undefined && p.tagline.length > 140) return 'The tagline can be up to 140 characters.';
  if (p.website !== undefined) return validateWebsite(p.website);
  return null;
}
export function validateOrganizationInput(input: OrganizationCreateInput): string | null {
  const profileError = validateProfileFields(input.profile);
  if (profileError) return profileError;
  if (input.locations.some((l) => !l.name.trim())) return 'Give every location a name.';
  if (input.departments.some((d) => !d.name.trim())) return 'Give every department a name.';
  if (new Set(input.departments.map((d) => d.name.trim().toLowerCase())).size !== input.departments.length) return 'Department names must be unique.';
  if (input.policies.some((p) => !p.title.trim() || !p.body.trim())) return 'Every policy needs a title and text.';
  if (input.invites.some((i) => !EMAIL.test(i.email) || i.roles.length === 0)) return 'Every invitation needs a valid email and at least one role.';
  if (new Set(input.invites.map((i) => i.email.toLowerCase())).size !== input.invites.length) return 'Invite each email once.';
  return null;
}

const PROFILE_KEYS = [
  'name', 'tagline', 'logoColor', 'logoGlyph', 'industry', 'district', 'description', 'website', 'size', 'structure', 'workArrangements', 'values',
  'culture', 'benefits', 'headquarters',
] as const satisfies readonly (keyof OrganizationProfilePatch)[];

/** Only the documented fields whose value changed. */
export function organizationProfilePatch(saved: Partial<OrganizationPublicProfile>, draft: Partial<OrganizationPublicProfile>): OrganizationProfilePatch {
  const out: Record<string, unknown> = {};
  for (const k of PROFILE_KEYS) {
    if (!(k in draft)) continue;
    if (JSON.stringify(draft[k]) !== JSON.stringify(saved[k])) out[k] = draft[k];
  }
  return out as OrganizationProfilePatch;
}

// ── adapters ──────────────────────────────────────────────────────────────
export function adaptMember(m: ApiSchemas['OrgMember'], op: string): OrgMember {
  if (!m || typeof m.id !== 'string' || !Array.isArray(m.roles)) throw contractViolation(op, 'Member is malformed');
  return { id: m.id, name: m.name, email: m.email, roles: m.roles.filter((r) => ORG_ROLES.includes(r)), departmentId: m.departmentId ?? null, recruitingFor: [...(m.recruitingFor ?? [])], status: m.status };
}
const adaptInvitation = (i: ApiSchemas['Invitation']): ApiInvitation => ({ id: i.id, email: i.email, roles: [...i.roles], sentAt: i.sentAt, status: i.status });

export function adaptWorkspace(w: ApiSchemas['OrganizationPrivateWorkspace']): ApiWorkspace {
  const op = 'GET /orgs/{orgId}/workspace';
  if (!w || typeof w.organizationId !== 'string' || !Array.isArray(w.members) || !Array.isArray(w.departments)) throw contractViolation(op, 'Workspace is malformed');
  return {
    organizationId: w.organizationId,
    tier: w.tier,
    locations: (w.locations ?? []).map((l) => ({ ...l })),
    departments: w.departments.map((d) => ({ ...d })),
    policies: (w.policies ?? []).map((p) => ({ ...p })),
    members: w.members.map((m) => adaptMember(m, op)),
    invitations: (w.invitations ?? []).map(adaptInvitation),
    workflows: (w.workflows ?? []).map((f) => ({ id: f.id, name: f.name, steps: [...f.steps] })),
    setupChecklist: { ...(w.setupChecklist ?? {}) },
  };
}

export interface OrganizationService {
  create(input: OrganizationCreateInput, opts: Call & { idempotencyKey: string }): Promise<{ organizationId: string }>;
  getWorkspace(orgId: string, opts?: Call): Promise<ApiWorkspace>;
  updateWorkspace(orgId: string, patch: WorkspacePatch, opts?: Call): Promise<ApiWorkspace>;
  updateProfile(orgId: string, patch: OrganizationProfilePatch, opts?: Call): Promise<OrganizationPublicProfile>;
  listMembers(orgId: string, search?: MemberSearch, opts?: Call): Promise<Paginated<OrgMember>>;
  invite(orgId: string, email: string, roles: OrgRole[], opts?: Call): Promise<ApiInvitation>;
  revokeInvitation(orgId: string, invitationId: string, opts?: Call): Promise<void>;
  setMemberRoles(orgId: string, memberId: string, roles: OrgRole[], opts?: Call): Promise<OrgMember>;
  setMemberStatus(orgId: string, memberId: string, status: 'active' | 'suspended', opts?: Call): Promise<OrgMember>;
  createDepartment(orgId: string, input: DepartmentInput, opts?: Call): Promise<Department>;
  updateDepartment(orgId: string, departmentId: string, input: DepartmentInput, opts?: Call): Promise<Department>;
  deleteDepartment(orgId: string, departmentId: string, opts?: Call): Promise<void>;
  createLocation(orgId: string, input: LocationInput, opts?: Call): Promise<OfficeLocation>;
  updateLocation(orgId: string, locationId: string, input: LocationInput, opts?: Call): Promise<OfficeLocation>;
  deleteLocation(orgId: string, locationId: string, opts?: Call): Promise<void>;
  getSubscription(orgId: string, opts?: Call): Promise<SubscriptionInfo>;
  setSubscription(orgId: string, tier: SubscriptionTier, opts?: Call): Promise<SubscriptionInfo>;
  getDashboard(orgId: string, opts?: Call): Promise<OrgDashboardCounts>;
  acceptInvitation(token: string, opts?: Call): Promise<void>;
}

export function createOrganizationService(client: ApiClient): OrganizationService {
  const org = (orgId: string) => ({ path: { orgId } });
  const W = { timeoutProfile: 'auth' as const };
  return {
    async create(input, opts) {
      await client.ensureReady({ signal: opts.signal });
      const r = await client.post('/orgs', { body: input, idempotencyKey: opts.idempotencyKey, ...W, signal: opts.signal });
      if (typeof r?.organizationId !== 'string') throw contractViolation('POST /orgs', 'No organisation id');
      return { organizationId: r.organizationId };
    },
    async getWorkspace(orgId, opts = {}) {
      return adaptWorkspace(await client.get('/orgs/{orgId}/workspace', { params: org(orgId), signal: opts.signal }));
    },
    async updateWorkspace(orgId, patch, opts = {}) {
      return adaptWorkspace(await client.patch('/orgs/{orgId}/workspace', { params: org(orgId), body: patch, ...W, signal: opts.signal }));
    },
    async updateProfile(orgId, patch, opts = {}) {
      const r = await client.patch('/orgs/{orgId}/profile', { params: org(orgId), body: patch, ...W, signal: opts.signal });
      if (!r || typeof r.id !== 'string') throw contractViolation('PATCH /orgs/{orgId}/profile', 'Profile is malformed');
      return r as OrganizationPublicProfile;
    },
    async listMembers(orgId, search = {}, opts = {}) {
      const op = 'GET /orgs/{orgId}/members';
      const page = await client.get('/orgs/{orgId}/members', { params: { ...org(orgId), query: search }, signal: opts.signal });
      return adaptPage(page, (m) => adaptMember(m, op), op);
    },
    async invite(orgId, email, roles, opts = {}) {
      return adaptInvitation(await client.post('/orgs/{orgId}/invitations', { params: org(orgId), body: { email: email.trim().toLowerCase(), roles }, ...W, signal: opts.signal }));
    },
    async revokeInvitation(orgId, invitationId, opts = {}) {
      await client.delete('/orgs/{orgId}/invitations/{invitationId}', { params: { path: { orgId, invitationId } }, ...W, signal: opts.signal });
    },
    async setMemberRoles(orgId, memberId, roles, opts = {}) {
      return adaptMember(await client.put('/orgs/{orgId}/members/{memberId}/roles', { params: { path: { orgId, memberId } }, body: { roles }, ...W, signal: opts.signal }), 'PUT …/roles');
    },
    async setMemberStatus(orgId, memberId, status, opts = {}) {
      return adaptMember(await client.put('/orgs/{orgId}/members/{memberId}/status', { params: { path: { orgId, memberId } }, body: { status }, ...W, signal: opts.signal }), 'PUT …/status');
    },
    async createDepartment(orgId, input, opts = {}) {
      return { ...(await client.post('/orgs/{orgId}/departments', { params: org(orgId), body: input, ...W, signal: opts.signal })) };
    },
    async updateDepartment(orgId, departmentId, input, opts = {}) {
      return { ...(await client.patch('/orgs/{orgId}/departments/{departmentId}', { params: { path: { orgId, departmentId } }, body: input, ...W, signal: opts.signal })) };
    },
    async deleteDepartment(orgId, departmentId, opts = {}) {
      await client.delete('/orgs/{orgId}/departments/{departmentId}', { params: { path: { orgId, departmentId } }, ...W, signal: opts.signal });
    },
    async createLocation(orgId, input, opts = {}) {
      return { ...(await client.post('/orgs/{orgId}/locations', { params: org(orgId), body: input, ...W, signal: opts.signal })) };
    },
    async updateLocation(orgId, locationId, input, opts = {}) {
      return { ...(await client.patch('/orgs/{orgId}/locations/{locationId}', { params: { path: { orgId, locationId } }, body: input, ...W, signal: opts.signal })) };
    },
    async deleteLocation(orgId, locationId, opts = {}) {
      await client.delete('/orgs/{orgId}/locations/{locationId}', { params: { path: { orgId, locationId } }, ...W, signal: opts.signal });
    },
    async getSubscription(orgId, opts = {}) {
      const r = await client.get('/orgs/{orgId}/subscription', { params: org(orgId), signal: opts.signal });
      if (!r || !Array.isArray(r.modules)) throw contractViolation('GET /orgs/{orgId}/subscription', 'Subscription is malformed');
      return { tier: r.tier, modules: [...r.modules] };
    },
    async setSubscription(orgId, tier, opts = {}) {
      const r = await client.put('/orgs/{orgId}/subscription', { params: org(orgId), body: { tier }, ...W, signal: opts.signal });
      return { tier: r.tier, modules: [...r.modules] };
    },
    async getDashboard(orgId, opts = {}) {
      const r = await client.get('/orgs/{orgId}/dashboard', { params: org(orgId), signal: opts.signal });
      if (typeof r?.openVacancies !== 'number') throw contractViolation('GET /orgs/{orgId}/dashboard', 'Dashboard is malformed');
      return { openVacancies: r.openVacancies, pendingLeave: r.pendingLeave, reviewsDue: r.reviewsDue, setupChecklist: { ...(r.setupChecklist ?? {}) } };
    },
    async acceptInvitation(token, opts = {}) {
      await client.ensureReady({ signal: opts.signal });
      await client.post('/invitations/{token}/accept', { params: { path: { token } }, ...W, signal: opts.signal });
    },
  };
}

/** Organisation-scoped query factories: keys carry the user AND organisation id. */
export const orgQueries = {
  workspace: (svc: OrganizationService, userId: string, orgId: string) => ({
    queryKey: queryKeys.org('api', userId, orgId, 'workspace'),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.getWorkspace(orgId, { signal }),
    staleTime: STALE_TIME.private,
  }),
  members: (svc: OrganizationService, userId: string, orgId: string, search: MemberSearch = {}) => ({
    queryKey: queryKeys.org('api', userId, orgId, 'members', search),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.listMembers(orgId, search, { signal }),
    staleTime: STALE_TIME.private,
  }),
  subscription: (svc: OrganizationService, userId: string, orgId: string) => ({
    queryKey: queryKeys.org('api', userId, orgId, 'subscription'),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.getSubscription(orgId, { signal }),
    staleTime: STALE_TIME.private,
  }),
  dashboard: (svc: OrganizationService, userId: string, orgId: string) => ({
    queryKey: queryKeys.org('api', userId, orgId, 'dashboard'),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.getDashboard(orgId, { signal }),
    staleTime: STALE_TIME.private,
  }),
};
