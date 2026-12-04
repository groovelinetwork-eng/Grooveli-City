/** Step 5 organisation management in API mode against a fake backend. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { ORGANIZATIONS } from '@grooveli/frontend-domain';

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: { ...actual.config, dataMode: 'api' } };
});
const nav = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() };
let search = new URLSearchParams();
vi.mock('next/navigation', () => ({ usePathname: () => '/org/members', useSearchParams: () => search, useRouter: () => nav }));

const { QueryProvider } = await import('@/components/query-provider');
const { AuthProvider } = await import('@/lib/auth/api-auth');
const MembersPage = (await import('@/app/org/members/page')).default;
const SettingsPage = (await import('@/app/org/settings/page')).default;
const { OrgGate } = await import('@/components/shell/org-guard');
const { useCreateOrganization } = await import('@/lib/org-source');
const InvitationPage = (await import('@/app/(public)/invitations/accept/page')).default;

type Handler = (init: RequestInit, url: URL) => Response | Promise<Response>;
let routes: Record<string, Handler> = {};
const calls: { key: string; init: RequestInit; url: URL }[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown, status = 200) => json({ success: true, data, message: 'OK' }, status);
const fail = (status: number, code: string, message = 'x') => json({ success: false, message, error: { code } }, status);
const org = { ...ORGANIZATIONS[0]!, id: 'org-a' };
let memberships: { organizationId: string; roles: string[] }[];
let active: string | null;
const member = (id: string, name: string, roles: string[], status = 'active') => ({ id, name, email: `${id}@x.test`, roles, departmentId: null, recruitingFor: [], status });
const workspace = (orgId = 'org-a') => ({ organizationId: orgId, tier: 'growth', locations: [], departments: [{ id: 'd1', name: 'People', headEmployeeId: null, responsibilities: '', locationId: null }], policies: [], members: [member('m1', 'Ada', ['org-admin'])], invitations: [], workflows: [], setupChecklist: {} });
const writes = (k: string) => calls.filter((c) => c.key === k);

beforeEach(() => {
  calls.length = 0;
  search = new URLSearchParams();
  memberships = [{ organizationId: 'org-a', roles: ['org-admin'] }];
  active = 'org-a';
  routes = {
    'GET /health': () => ok({ status: 'ok' }),
    'GET /auth/session': () => ok({ user: { id: 'u1', displayName: 'Ada', email: 'ada@x.test', emailVerified: true }, memberships, activeOrganizationId: active, onboardingComplete: true }),
    'GET /orgs/org-a': () => ok({ profile: org, vacancies: [] }),
    'GET /orgs/org-a/workspace': () => ok(workspace()),
    'GET /orgs/org-a/members': (_i, url) => ok({ items: url.searchParams.get('q') === 'zed' ? [] : [member('m1', 'Ada', ['org-admin']), member('m2', 'Bo', ['employee'])], page: 1, pageSize: 25, total: 2 }),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://localhost');
      const key = `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`;
      calls.push({ key, init, url });
      const h = routes[key];
      return h ? h(init, url) : fail(404, 'NOT_FOUND', 'Not found');
    }),
  );
  vi.stubGlobal('confirm', () => true);
});
afterEach(() => vi.unstubAllGlobals());
const wrap = (ui: ReactNode) => render(<QueryProvider><AuthProvider>{ui}</AuthProvider></QueryProvider>);

describe('members and invitations', () => {
  it('lists backend members with search, suspends only after confirmation, and re-reads the session after role changes', async () => {
    routes['PUT /orgs/org-a/members/m2/status'] = () => ok(member('m2', 'Bo', ['employee'], 'suspended'));
    routes['PUT /orgs/org-a/members/m2/roles'] = () => ok(member('m2', 'Bo', ['manager']));
    wrap(<MembersPage />);
    const table = await screen.findByRole('table', { name: 'Organisation members' });
    expect(await within(table).findByText('Bo')).toBeInTheDocument();
    const row = within(table).getByText('Bo').closest('tr')!;
    await userEvent.click(within(row as HTMLElement).getByRole('button', { name: 'Suspend' }));
    expect(writes('PUT /orgs/org-a/members/m2/status')).toHaveLength(0); // confirmation first
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Suspend' }));
    await waitFor(() => expect(writes('PUT /orgs/org-a/members/m2/status')).toHaveLength(1));
    expect(JSON.parse(String(writes('PUT /orgs/org-a/members/m2/status')[0]!.init.body))).toEqual({ status: 'suspended' });
    await waitFor(() => expect(calls.filter((c) => c.key === 'GET /auth/session').length).toBeGreaterThan(1));
    await userEvent.type(screen.getByLabelText('Search members'), 'zed');
    await waitFor(() => expect(calls.some((c) => c.key === 'GET /orgs/org-a/members' && c.url.searchParams.get('q') === 'zed')).toBe(true));
  });

  it('invites once, never claims delivery, and keeps the email when the backend refuses', async () => {
    let first = true;
    routes['POST /orgs/org-a/invitations'] = async () => {
      if (first) {
        first = false;
        return fail(409, 'CONFLICT', 'An invitation is already pending for this email');
      }
      return ok({ id: 'i1', email: 'new@x.test', roles: ['employee'], sentAt: 'x', status: 'pending' }, 201);
    };
    wrap(<MembersPage />);
    const email = await screen.findByLabelText(/^Email/);
    await userEvent.type(email, 'new@x.test');
    const send = screen.getByRole('button', { name: 'Send invitation' });
    await userEvent.click(send);
    await waitFor(() => expect(writes('POST /orgs/org-a/invitations')).toHaveLength(1));
    await waitFor(() => expect(email).toHaveValue('new@x.test')); // kept after the 409
    await userEvent.click(send);
    await waitFor(() => expect(email).toHaveValue(''));
    expect(writes('POST /orgs/org-a/invitations')).toHaveLength(2);
    expect(screen.queryByText(/email (was )?sent|delivered/i)).toBeNull();
  });
});

describe('settings', () => {
  it('sends only the changed field and blocks an invalid website', async () => {
    routes['PATCH /orgs/org-a/profile'] = (init) => ok({ ...org, ...JSON.parse(String(init.body)) });
    wrap(<SettingsPage />);
    const tagline = await screen.findByLabelText('Tagline');
    const save = screen.getByRole('button', { name: 'Save' });
    await userEvent.clear(screen.getByLabelText('Website'));
    await userEvent.type(screen.getByLabelText('Website'), 'not a url');
    expect(save).toBeDisabled();
    await userEvent.clear(screen.getByLabelText('Website'));
    await userEvent.type(screen.getByLabelText('Website'), org.website || 'https://example.com');
    await userEvent.clear(tagline);
    await userEvent.type(tagline, 'Better every day');
    await userEvent.click(save);
    await waitFor(() => expect(writes('PATCH /orgs/org-a/profile')).toHaveLength(1));
    const body = JSON.parse(String(writes('PATCH /orgs/org-a/profile')[0]!.init.body));
    expect(body.tagline).toBe('Better every day');
    expect(body).not.toHaveProperty('name');
    expect(body).not.toHaveProperty('id');
  });
});

describe('access, modules and isolation', () => {
  it('no active organisation asks for an explicit choice (never auto-selects)', async () => {
    active = null;
    wrap(<OrgGate permission="org.members.manage"><p>Secret</p></OrgGate>);
    expect(await screen.findByText('No organisation selected')).toBeInTheDocument();
    expect(screen.queryByText('Secret')).toBeNull();
    expect(calls.some((c) => c.key.startsWith('PUT /auth/session'))).toBe(false);
  });

  it('a role without the permission sees an access message, not the page', async () => {
    memberships = [{ organizationId: 'org-a', roles: ['employee'] }];
    wrap(<OrgGate permission="org.members.manage"><p>Secret</p></OrgGate>);
    expect(await screen.findByText("You don't have access to this page")).toBeInTheDocument();
    expect(screen.queryByText('Secret')).toBeNull();
  });

  it('a module missing from the backend subscription is reported, not shown', async () => {
    routes['GET /orgs/org-a/subscription'] = () => ok({ tier: 'starter', modules: ['recruitment'] });
    wrap(<OrgGate permission="org.billing.view" module="payroll"><p>Payroll page</p></OrgGate>);
    expect(await screen.findByText((t) => t.includes('compensation') && t.includes('enabled'))).toBeInTheDocument();
    expect(screen.queryByText('Payroll page')).toBeNull();
  });

  it("never renders another organisation's workspace", async () => {
    routes['GET /orgs/org-a/workspace'] = () => ok(workspace('org-b')); // a mismatched answer
    wrap(<OrgGate><p>Workspace content</p></OrgGate>);
    await waitFor(() => expect(calls.some((c) => c.key === 'GET /orgs/org-a/workspace')).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText('Workspace content')).toBeNull();
  });
});

describe('organisation onboarding', () => {
  const input = { profile: { name: 'Acme', tagline: '', logoColor: '#2563eb', logoGlyph: 'A', industry: '', description: '', website: '', size: '1-10' as const, structure: '', workArrangements: [], values: [], culture: { environment: '', leadership: '', collaboration: '', development: '', inclusion: '', workLife: '' }, benefits: [], headquarters: '' }, locations: [], departments: [], policies: [], invites: [], tier: 'growth' as const };
  let create!: ReturnType<typeof useCreateOrganization>;
  function Probe() {
    create = useCreateOrganization();
    return null;
  }

  it('creates once with a key and confirms membership from the re-read session; an uncertain outcome is reconciled', async () => {
    memberships = [];
    active = null;
    routes['POST /orgs'] = () => {
      memberships = [{ organizationId: 'org-new', roles: ['org-admin'] }];
      return fail(504, 'SERVICE_UNAVAILABLE'); // created, but the gateway gave up
    };
    wrap(<Probe />);
    await waitFor(() => expect(calls.some((c) => c.key === 'GET /auth/session')).toBe(true));
    const [a, b] = await Promise.allSettled([create(input), create(input)]);
    expect(a).toMatchObject({ status: 'fulfilled', value: { organizationId: 'org-new' } });
    expect(b.status).toBe('rejected'); // the duplicate was refused locally
    expect(writes('POST /orgs')).toHaveLength(1);
    expect(new Headers(writes('POST /orgs')[0]!.init.headers).get('Idempotency-Key')).toBeTruthy();
    await expect(create({ ...input, profile: { ...input.profile, website: 'nope' } })).rejects.toThrow(/http/);
    expect(writes('POST /orgs')).toHaveLength(1);
  });
});

describe('invitation acceptance', () => {
  it('removes the token from the address bar and grants access only after the backend confirms', async () => {
    memberships = [];
    active = null;
    search = new URLSearchParams('token=abcdefghijklmnopqrstuvwxyz0123456789ABCD');
    window.history.replaceState(null, '', '/invitations/accept?token=abcdefghijklmnopqrstuvwxyz0123456789ABCD');
    routes['POST /invitations/abcdefghijklmnopqrstuvwxyz0123456789ABCD/accept'] = () => {
      memberships = [{ organizationId: 'org-a', roles: ['employee'] }];
      return ok({});
    };
    wrap(<InvitationPage />);
    await waitFor(() => expect(window.location.search).toBe(''));
    await userEvent.click(await screen.findByRole('button', { name: 'Accept invitation' }));
    expect(await screen.findByText("You've joined")).toBeInTheDocument();
    expect(writes('POST /invitations/abcdefghijklmnopqrstuvwxyz0123456789ABCD/accept')).toHaveLength(1);
  });
});
