/** Step 7 HR in API mode against a fake backend. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { ORGANIZATIONS } from '@grooveli/frontend-domain';

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: { ...actual.config, dataMode: 'api', hrDocumentUploadMaxBytes: 4 * 1024 * 1024 } };
});
vi.mock('next/navigation', () => ({
  usePathname: () => '/org/people',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const { QueryProvider } = await import('@/components/query-provider');
const { AuthProvider } = await import('@/lib/auth/api-auth');
const PeoplePage = (await import('@/app/org/people/page')).default;
const MePage = (await import('@/app/org/me/page')).default;
const LeavePage = (await import('@/app/org/hr/leave/page')).default;
const { ApiEmployeeDocuments } = await import('@/components/hr/api-employee-documents');
const { useHrEmployee } = await import('@/lib/hr-source');

type Handler = (init: RequestInit, url: URL) => Response | Promise<Response>;
let routes: Record<string, Handler> = {};
const calls: { key: string; init: RequestInit; url: URL }[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown, status = 200) => json({ success: true, data, message: 'OK' }, status);
const fail = (status: number, code: string, message = 'x') => json({ success: false, message, error: { code } }, status);
const org = { ...ORGANIZATIONS[0]!, id: 'org-a' };
const avatar = { body: 0, skin: 0, hair: 0, hairColor: 0, outfit: 0, outfitColor: 0, accessory: 0 };
const emp = (id: string, name: string, over: Record<string, unknown> = {}) => ({ id, organizationId: 'org-a', name, title: 'Analyst', departmentId: 'd1', locationId: 'l1', managerId: null, email: `${id}@x.test`, startDate: '2025-01-06', employmentType: 'full-time', status: 'active', avatar, publicDirectory: false, documents: [], lifecycleTasks: [], emergencyContact: '', ...over });
let roles: string[];
const writes = (k: string) => calls.filter((c) => c.key === k);

beforeEach(() => {
  calls.length = 0;
  roles = ['hr-manager'];
  routes = {
    'GET /health': () => ok({ status: 'ok' }),
    'GET /auth/session': () => ok({ user: { id: 'u1', displayName: 'Ada', email: 'ada@x.test', emailVerified: true }, memberships: [{ organizationId: 'org-a', roles }], activeOrganizationId: 'org-a', onboardingComplete: true }),
    'GET /orgs/org-a': () => ok({ profile: org, vacancies: [] }),
    'GET /orgs/org-a/workspace': () => ok({ organizationId: 'org-a', tier: 'growth', locations: [{ id: 'l1', name: 'Lagos HQ', city: 'Lagos', address: '', headcountCapacity: 10 }, { id: 'l2', name: 'Abuja', city: 'Abuja', address: '', headcountCapacity: 5 }], departments: [{ id: 'd1', name: 'Data', headEmployeeId: null, responsibilities: '', locationId: null }], policies: [], members: [], invitations: [], workflows: [], setupChecklist: {} }),
    'GET /orgs/org-a/subscription': () => ok({ tier: 'growth', modules: ['hr', 'recruitment'] }),
    'GET /orgs/org-a/hr/employees': () => ok({ items: [emp('e1', 'Grace Okafor'), emp('e2', 'Tunde Bello', { locationId: 'l2' })], page: 1, pageSize: 100, total: 2 }),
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
});
afterEach(() => vi.unstubAllGlobals());
const wrap = (ui: ReactNode) => render(<QueryProvider><AuthProvider>{ui}</AuthProvider></QueryProvider>);

describe('directory', () => {
  it('lists backend employees and filters by location', async () => {
    wrap(<PeoplePage />);
    const table = await screen.findByRole('table', { name: 'Employees' });
    expect(within(table).getByText('Grace Okafor')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Location'), 'l2');
    await waitFor(() => expect(within(table).queryByText('Grace Okafor')).toBeNull());
    expect(within(table).getByText('Tunde Bello')).toBeInTheDocument();
  });

  it('a directory failure is an error, never an empty list', async () => {
    routes['GET /orgs/org-a/hr/employees'] = () => fail(500, 'INTERNAL');
    wrap(<PeoplePage />);
    expect(await screen.findByText(/Something went wrong|Something needs attention|temporarily unavailable/, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Employees' })).toBeNull();
  }, 15_000);

  it("never shows an employee record that belongs to another organisation", async () => {
    routes['GET /orgs/org-a/hr/employees/e9'] = () => ok(emp('e9', 'Other Org Person', { organizationId: 'org-b' }));
    let seen: unknown = 'unset';
    function Probe() {
      const r = useHrEmployee('e9');
      seen = r.employee;
      return <p>{r.query?.status}</p>;
    }
    wrap(<Probe />);
    expect(await screen.findByText('success')).toBeInTheDocument();
    expect(seen).toBeNull();
  });
});

describe('self-service', () => {
  const me = { record: emp('e1', 'Grace Okafor', { lifecycleTasks: [] }), leaveBalance: { annual: 12, sick: 5 }, leave: [], policiesToAcknowledge: [{ id: 'p1', title: 'Code of conduct', category: 'conduct', body: '<img src=x onerror=alert(1)>Be kind', updatedAt: '2026-11-01', acknowledgements: 3 }], payslips: [] };

  it('resolves the record through /me/employee, clocks in once, validates leave and acknowledges only on an explicit click', async () => {
    roles = ['employee'];
    routes['GET /me/employee'] = () => ok(me);
    routes['GET /orgs/org-a/hr/attendance'] = () => ok({ items: [], page: 1, pageSize: 100, total: 0 });
    let release!: () => void;
    routes['POST /orgs/org-a/hr/attendance/clock-in'] = async () => {
      await new Promise<void>((r) => (release = r));
      return ok({ employeeId: 'e1', date: new Date().toISOString().slice(0, 10), status: 'present', hours: 0 });
    };
    routes['POST /orgs/org-a/hr/policies/p1/acknowledge'] = () => ok(null);
    const { container } = wrap(<MePage />);
    expect(await screen.findByText('annual: 12 days left')).toBeInTheDocument();
    expect(calls.find((c) => c.key === 'GET /me/employee')!.url.searchParams.get('orgId')).toBe('org-a');

    const clock = await screen.findByRole('button', { name: 'Clock in (office)' });
    await userEvent.click(clock);
    await userEvent.click(clock);
    await waitFor(() => expect(writes('POST /orgs/org-a/hr/attendance/clock-in')).toHaveLength(1));
    expect(JSON.parse(String(writes('POST /orgs/org-a/hr/attendance/clock-in')[0]!.init.body))).toEqual({ employeeId: 'e1', status: 'present' });
    release();

    const from = screen.getByLabelText('From');
    await userEvent.clear(from);
    await userEvent.type(from, '2099-12-10');
    expect(screen.getByRole('button', { name: 'Request leave' })).toBeDisabled(); // end before start

    await userEvent.click(screen.getByRole('button', { name: 'Read & acknowledge' }));
    expect(writes('POST /orgs/org-a/hr/policies/p1/acknowledge')).toHaveLength(0);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Be kind/)).toBeInTheDocument();
    expect(container.ownerDocument.querySelector('dialog img')).toBeNull(); // policy text is plain text
    await userEvent.click(within(dialog).getByRole('button', { name: 'I have read this policy' }));
    await waitFor(() => expect(writes('POST /orgs/org-a/hr/policies/p1/acknowledge')).toHaveLength(1));
  });

  it('a member without an employee record is told so (no guessing by name or email)', async () => {
    roles = ['employee'];
    routes['GET /me/employee'] = () => fail(404, 'NOT_FOUND', 'No employee record');
    wrap(<MePage />);
    expect(await screen.findByText(/don.t have an employee record in this organisation/)).toBeInTheDocument();
    expect(calls.some((c) => c.key.includes('/hr/employees/'))).toBe(false);
  });
});

describe('leave approvals', () => {
  it('confirms each decision, sends one request, and never computes balances locally', async () => {
    routes['GET /orgs/org-a/hr/leave'] = () => ok({ items: [{ id: 'l1', employeeId: 'e1', type: 'annual', start: '2026-12-10', end: '2026-12-11', days: 2, reason: '', status: 'pending' }], page: 1, pageSize: 100, total: 1 });
    routes['POST /orgs/org-a/hr/leave/l1/decision'] = () => ok({ id: 'l1', status: 'approved' });
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    wrap(<LeavePage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(confirm).toHaveBeenCalled();
    expect(writes('POST /orgs/org-a/hr/leave/l1/decision')).toHaveLength(0);
    confirm.mockReturnValue(true);
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(writes('POST /orgs/org-a/hr/leave/l1/decision')).toHaveLength(1));
    expect(JSON.parse(String(writes('POST /orgs/org-a/hr/leave/l1/decision')[0]!.init.body))).toEqual({ decision: 'approved' });
    expect(screen.queryByText('Balance after')).toBeNull();
  });

  it('a manager without approval rights sees the access message', async () => {
    roles = ['employee'];
    wrap(<LeavePage />);
    expect(await screen.findByText("You don't have access to this page")).toBeInTheDocument();
    expect(calls.some((c) => c.key === 'GET /orgs/org-a/hr/leave')).toBe(false);
  });
});

describe('documents', () => {
  it('rejects unsupported files before upload and fetches a download link only on click', async () => {
    routes['GET /orgs/org-a/hr/employees/e1/documents'] = () => ok([{ id: 'd1', name: 'Contract', kind: 'contract', addedOn: '2026-01-01', sizeKb: 10 }]);
    routes['GET /orgs/org-a/hr/employees/e1/documents/d1'] = () => ok({ downloadUrl: 'https://files.example.test/d1?sig=1', expiresAt: 'x' });
    const tab = { close: vi.fn(), location: { href: '' }, opener: {} as unknown };
    vi.stubGlobal('open', vi.fn(() => tab));
    wrap(<ApiEmployeeDocuments employee={emp('e1', 'Grace Okafor') as never} />);
    expect(await screen.findByText('📄 Contract')).toBeInTheDocument();
    expect(calls.some((c) => c.key.endsWith('/documents/d1'))).toBe(false);
    const input = screen.getByLabelText('Upload document') as HTMLInputElement;
    await userEvent.upload(input, new File(['x'], 'tool.exe', { type: 'application/octet-stream' }), { applyAccept: false });
    expect(await screen.findByText('Upload a PDF, Word (.docx), PNG or JPEG file.')).toBeInTheDocument();
    expect(calls.some((c) => c.key.startsWith('POST'))).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(tab.location.href).toBe('https://files.example.test/d1?sig=1'));
    expect(tab.opener).toBeNull();
  });
});
