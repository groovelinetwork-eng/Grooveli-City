/** Step 8 payroll in API mode against a fake backend. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { ORGANIZATIONS } from '@grooveli/frontend-domain';

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: { ...actual.config, dataMode: 'api' } };
});
vi.mock('next/navigation', () => ({
  usePathname: () => '/org/payroll',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const { QueryProvider } = await import('@/components/query-provider');
const { AuthProvider } = await import('@/lib/auth/api-auth');
const SalaryPage = (await import('@/app/org/payroll/page')).default;
const RunPage = (await import('@/app/org/payroll/run/page')).default;
const { ApiPayslip, ApiCompensationTab } = await import('@/components/payroll/api-payroll-views');

type Handler = (init: RequestInit, url: URL) => Response | Promise<Response>;
let routes: Record<string, Handler> = {};
const calls: { key: string; init: RequestInit; url: URL }[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown, status = 200) => json({ success: true, data, message: 'OK' }, status);
const fail = (status: number, code: string, message = 'x') => json({ success: false, message, error: { code } }, status);
const org = { ...ORGANIZATIONS[0]!, id: 'org-a' };
const avatar = { body: 0, skin: 0, hair: 0, hairColor: 0, outfit: 0, outfitColor: 0, accessory: 0 };
const emp = (id: string, name: string) => ({ id, organizationId: 'org-a', name, title: 'Analyst', departmentId: 'd1', locationId: 'l1', managerId: null, email: `${id}@x.test`, startDate: '2025-01-06', employmentType: 'full-time', status: 'active', avatar, publicDirectory: false, documents: [], lifecycleTasks: [], emergencyContact: '' });
const comp = { employeeId: 'e1', structureId: 's1', baseMonthly: 450000, currency: 'NGN', effectiveFrom: '2026-01-01', bankOnFile: true, history: [{ date: '2026-01-01', baseMonthly: 450000, reason: 'Hire' }] };
const slip = { employeeId: 'e1', employeeName: 'Grace Okafor', period: '2026-11', lines: [{ label: 'Base salary', amount: 450000, kind: 'earning' }, { label: 'Pension', amount: 36000, kind: 'deduction' }], gross: 450000, totalDeductions: 36000, net: 414000, warnings: [] };
const preview = (over: Record<string, unknown> = {}) => ({ id: 'pv1', organizationId: 'org-a', period: '2026-11', createdAt: new Date().toISOString(), status: 'draft', payslips: [slip], totals: { gross: 450000, deductions: 36000, net: 414000, headcount: 1 }, simulated: true, ...over });
let roles: string[];
let previews: ReturnType<typeof preview>[];
const writes = (k: string) => calls.filter((c) => c.key === k);

beforeEach(() => {
  calls.length = 0;
  roles = ['payroll-officer'];
  previews = [];
  routes = {
    'GET /health': () => ok({ status: 'ok' }),
    'GET /auth/session': () => ok({ user: { id: 'u1', displayName: 'Ada', email: 'ada@x.test', emailVerified: true }, memberships: [{ organizationId: 'org-a', roles }], activeOrganizationId: 'org-a', onboardingComplete: true }),
    'GET /orgs/org-a': () => ok({ profile: org, vacancies: [] }),
    'GET /orgs/org-a/workspace': () => ok({ organizationId: 'org-a', tier: 'enterprise', locations: [], departments: [{ id: 'd1', name: 'Data', headEmployeeId: null, responsibilities: '', locationId: null }], policies: [], members: [], invitations: [], workflows: [], setupChecklist: {} }),
    'GET /orgs/org-a/subscription': () => ok({ tier: 'enterprise', modules: ['hr', 'payroll'] }),
    'GET /orgs/org-a/hr/employees': () => ok({ items: [emp('e1', 'Grace Okafor'), emp('e2', 'Tunde Bello')], page: 1, pageSize: 100, total: 2 }),
    'GET /orgs/org-a/payroll/compensation': () => ok({ items: [comp], page: 1, pageSize: 100, total: 1 }),
    'GET /orgs/org-a/payroll/structures': () => ok([{ id: 's1', grade: 'G2', minBase: 300000, maxBase: 600000, componentIds: [] }]),
    'GET /orgs/org-a/payroll/previews': () => ok(previews),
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

describe('salary records', () => {
  it('shows backend figures only, flags unassigned employees, and changes pay once after confirmation', async () => {
    previews = [preview({ status: 'approved-preview' })];
    routes['PUT /orgs/org-a/payroll/compensation/e1'] = (init) => ok({ ...comp, ...JSON.parse(String(init.body)) });
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    wrap(<SalaryPage />);
    expect(await screen.findByText('₦450,000')).toBeInTheDocument(); // the backend's base, exact
    expect(await screen.findByText('₦414,000')).toBeInTheDocument(); // latest approved preview net, from the backend
    expect(screen.queryByText('Monthly base total')).toBeNull(); // no browser-summed totals in API mode
    expect(screen.getByText(/1 employee has no compensation assigned/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Adjust' }));
    const dialog = await screen.findByRole('dialog');
    const base = within(dialog).getByLabelText(/New base/);
    await userEvent.clear(base);
    await userEvent.type(base, '500000');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save adjustment' }));
    expect(await within(dialog).findByText(/Give a reason/)).toBeInTheDocument(); // validated before sending
    expect(writes('PUT /orgs/org-a/payroll/compensation/e1')).toHaveLength(0);
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Promotion');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save adjustment' }));
    await waitFor(() => expect(writes('PUT /orgs/org-a/payroll/compensation/e1')).toHaveLength(1));
    expect(confirm).toHaveBeenCalled();
    expect(JSON.parse(String(writes('PUT /orgs/org-a/payroll/compensation/e1')[0]!.init.body))).toEqual({ baseMonthly: 500000, reason: 'Promotion', structureId: 's1' });
  });

  it('a compensation failure is an error, never ₦0', async () => {
    routes['GET /orgs/org-a/payroll/compensation'] = () => fail(500, 'INTERNAL');
    wrap(<SalaryPage />);
    expect(await screen.findByText(/Something went wrong|Something needs attention|temporarily unavailable/, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByText('₦0')).toBeNull();
  }, 15_000);
});

describe('payroll run preview', () => {
  it('asks for confirmation, sends one request with a key, and reconciles an uncertain outcome by reading the period', async () => {
    routes['POST /orgs/org-a/payroll/previews'] = () => {
      previews = [preview()]; // created, then the gateway gave up
      return fail(504, 'SERVICE_UNAVAILABLE');
    };
    wrap(<RunPage />);
    const period = await screen.findByLabelText('Pay period (month)');
    await userEvent.clear(period);
    await userEvent.type(period, '2026-11');
    await userEvent.click(screen.getByRole('button', { name: '2. Prepare preview' }));
    expect(writes('POST /orgs/org-a/payroll/previews')).toHaveLength(0); // confirmation first
    const dialog = await screen.findByRole('dialog');
    const go = within(dialog).getByRole('button', { name: 'Generate draft preview' });
    await userEvent.dblClick(go);
    expect(await screen.findByRole('link', { name: 'Grace Okafor' })).toHaveAttribute('href', '/org/payroll/payslips/pv1/e1'); // the reconciled draft is shown
    expect(writes('POST /orgs/org-a/payroll/previews')).toHaveLength(1);
    expect(new Headers(writes('POST /orgs/org-a/payroll/previews')[0]!.init.headers).get('Idempotency-Key')).toBeTruthy();
    expect(calls.some((c) => c.key === 'GET /orgs/org-a/payroll/previews' && c.url.searchParams.get('period') === '2026-11')).toBe(true);
    expect(screen.getAllByText('₦414,000').length).toBeGreaterThan(0); // the backend's net, not recalculated
    expect(screen.queryByText(/payment successful|salaries paid/i)).toBeNull();
  });
});

describe('payslips and compensation visibility', () => {
  it('an employee sees their own approved payslip; another person’s is refused by the backend', async () => {
    roles = ['employee'];
    routes['GET /orgs/org-a/payroll/previews/pv1/payslips/e1'] = () => ok(slip);
    routes['GET /orgs/org-a/payroll/previews/pv1/payslips/e2'] = () => fail(403, 'FORBIDDEN', 'You can only see your own payslip');
    const own = wrap(<ApiPayslip runId="pv1" employeeId="e1" />);
    expect(await screen.findByText('NOT AN OFFICIAL PAYSLIP')).toBeInTheDocument();
    expect(screen.getByText('₦414,000')).toBeInTheDocument();
    own.unmount();
    wrap(<ApiPayslip runId="pv1" employeeId="e2" />);
    expect(await screen.findByText('You can only view your own approved payslip previews')).toBeInTheDocument();
    expect(screen.queryByText('₦414,000')).toBeNull();
  });

  it('an employee without compensation sees an honest empty state, not demo salary data', async () => {
    roles = ['hr-manager'];
    wrap(<ApiCompensationTab employeeId="e2" />);
    expect(await screen.findByText('No compensation assigned')).toBeInTheDocument();
  });
});
