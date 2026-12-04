import { describe, expect, it, vi } from 'vitest';
import { adaptWorkspace, createApiClient, createOrganizationService, organizationProfilePatch, orgQueries, validateOrganizationInput, validateProfileFields, type OrganizationCreateInput } from '../src/api';
import { ORGANIZATIONS } from '../src/fixtures/orgs';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown, status = 200) => json({ success: true, data, message: 'OK' }, status);
function backend(handler: (key: string, init: RequestInit) => Response) {
  const calls: { key: string; init: RequestInit }[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const u = new URL(String(input), 'http://x');
    const key = `${init.method ?? 'GET'} ${u.pathname.replace('/api/v1', '')}${u.search}`;
    if (key === 'GET /health') return ok({ status: 'ok' });
    calls.push({ key, init });
    return handler(key, init);
  }) as unknown as typeof globalThis.fetch;
  return { svc: createOrganizationService(createApiClient({ baseUrl: '/api/v1', fetch })), calls };
}
const org = ORGANIZATIONS[0]!;
const input = (over: Partial<OrganizationCreateInput['profile']> = {}): OrganizationCreateInput => ({
  profile: { name: 'Acme', tagline: '', logoColor: '#2563eb', logoGlyph: 'A', industry: 'Tech', description: '', website: '', size: '1-10', structure: '', workArrangements: ['hybrid'], values: [], culture: { environment: '', leadership: '', collaboration: '', development: '', inclusion: '', workLife: '' }, benefits: [], headquarters: '', ...over },
  locations: [],
  departments: [{ name: 'Ops', responsibilities: '' }],
  policies: [],
  invites: [],
  tier: 'growth',
});

describe('organisation validation and patches', () => {
  it('mirrors the backend rules', () => {
    expect(validateOrganizationInput(input())).toBeNull();
    expect(validateOrganizationInput(input({ name: ' ' }))).toMatch(/name/);
    expect(validateOrganizationInput(input({ website: 'example.com' }))).toMatch(/http/);
    expect(validateOrganizationInput(input({ logoColor: 'blue' }))).toMatch(/#RRGGBB/);
    expect(validateOrganizationInput({ ...input(), departments: [{ name: 'Ops', responsibilities: '' }, { name: 'ops', responsibilities: '' }] })).toMatch(/unique/);
    expect(validateOrganizationInput({ ...input(), invites: [{ email: 'a@x.test', roles: ['employee'] }, { email: 'A@x.test', roles: ['manager'] }] })).toMatch(/once/);
    expect(validateProfileFields({ website: 'https://ok.example' })).toBeNull();
  });

  it('patches only changed documented fields (never id)', () => {
    expect(organizationProfilePatch(org, { ...org, tagline: 'New', id: 'other' })).toEqual({ tagline: 'New' });
    expect(organizationProfilePatch(org, { ...org })).toEqual({});
  });
});

describe('organisation service', () => {
  it('creates once with an idempotency key; a failure is not retried', async () => {
    const { svc, calls } = backend(() => ok({ organizationId: 'org-new' }, 201));
    expect(await svc.create(input(), { idempotencyKey: 'k1' })).toEqual({ organizationId: 'org-new' });
    expect(new Headers(calls[0]!.init.headers).get('Idempotency-Key')).toBe('k1');
    const failing = backend(() => json({ success: false, message: 'x', error: { code: 'INTERNAL' } }, 500));
    await expect(failing.svc.create(input(), { idempotencyKey: 'k2' })).rejects.toMatchObject({ category: 'server' });
    expect(failing.calls).toHaveLength(1);
  });

  it('sends member search, role and status changes to the documented paths', async () => {
    const member = { id: 'm1', name: 'Bo', email: 'bo@x.test', roles: ['manager'], departmentId: null, recruitingFor: [], status: 'active' };
    const { svc, calls } = backend((key) => (key.startsWith('GET') ? ok({ items: [member], page: 1, pageSize: 25, total: 1 }) : ok(member)));
    expect((await svc.listMembers('o1', { q: 'bo', status: 'active', page: 1, pageSize: 25 })).items[0]!.id).toBe('m1');
    await svc.setMemberRoles('o1', 'm1', ['manager', 'recruiter']);
    await svc.setMemberStatus('o1', 'm1', 'suspended');
    await svc.invite('o1', ' New@X.test ', ['employee']);
    expect(calls.map((c) => c.key)).toEqual(['GET /orgs/o1/members?q=bo&status=active&page=1&pageSize=25', 'PUT /orgs/o1/members/m1/roles', 'PUT /orgs/o1/members/m1/status', 'POST /orgs/o1/invitations']);
    expect(JSON.parse(String(calls[3]!.init.body))).toEqual({ email: 'new@x.test', roles: ['employee'] });
  });

  it('surfaces backend rules (last admin, department in use) as errors', async () => {
    const { svc } = backend(() => json({ success: false, message: 'The organisation must keep at least one active org-admin', error: { code: 'NOT_ALLOWED_IN_STATE' } }, 409));
    await expect(svc.setMemberRoles('o1', 'm1', ['employee'])).rejects.toMatchObject({ category: 'invalid-state', message: 'The organisation must keep at least one active org-admin' });
    await expect(svc.deleteDepartment('o1', 'd1')).rejects.toMatchObject({ category: 'invalid-state' });
  });

  it('adapts the workspace (including expired invitations) and keys data by user and organisation', () => {
    const ws = adaptWorkspace({ organizationId: 'o1', tier: 'growth', locations: [], departments: [], policies: [], members: [], invitations: [{ id: 'i1', email: 'a@x.test', roles: ['employee'], sentAt: 'x', status: 'expired' }], workflows: [], setupChecklist: { profile: true } });
    expect(ws.invitations[0]!.status).toBe('expired');
    const { svc } = backend(() => ok(null));
    expect(orgQueries.workspace(svc, 'u1', 'o1').queryKey).toEqual(['grooveli', 'api', 'org', 'u1', 'o1', 'workspace']);
    expect(orgQueries.workspace(svc, 'u1', 'o1').queryKey).not.toEqual(orgQueries.workspace(svc, 'u1', 'o2').queryKey);
  });
});
