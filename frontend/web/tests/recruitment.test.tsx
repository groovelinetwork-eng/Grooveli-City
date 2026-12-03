/** Step 6 employer recruitment in API mode against a fake backend. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { JOBS, ORGANIZATIONS } from '@grooveli/frontend-domain';

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: { ...actual.config, dataMode: 'api' } };
});
let search = new URLSearchParams('job=j1');
vi.mock('next/navigation', () => ({
  usePathname: () => '/org/recruitment/pipeline',
  useSearchParams: () => search,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const { QueryProvider } = await import('@/components/query-provider');
const { AuthProvider } = await import('@/lib/auth/api-auth');
const PipelinePage = (await import('@/app/org/recruitment/pipeline/page')).default;
const VacanciesPage = (await import('@/app/org/recruitment/page')).default;
const { ScheduleInterviewDialog, ApplicantDetail } = await import('@/components/recruitment/recruitment-components');

type Handler = (init: RequestInit, url: URL) => Response | Promise<Response>;
let routes: Record<string, Handler> = {};
const calls: { key: string; init: RequestInit }[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown, status = 200) => json({ success: true, data, message: 'OK' }, status);
const fail = (status: number, code: string, message = 'x') => json({ success: false, message, error: { code } }, status);
const org = { ...ORGANIZATIONS[0]!, id: 'org-a' };
const job = { ...JOBS[0]!, id: 'j1', organizationId: 'org-a', status: 'published', title: 'Data Analyst', closesOn: '2099-01-01' };
const app = (id: string, name: string, status: string) => ({ id, jobId: 'j1', candidateId: `c-${id}`, candidateName: name, status, submittedAt: '2026-11-20T10:00:00.000Z', coverLetter: 'Hi', fitScore: 70, history: [{ status: 'submitted', at: '2026-11-20T10:00:00.000Z' }] });
let roles: string[];
let apps: ReturnType<typeof app>[];
const writes = (k: string) => calls.filter((c) => c.key === k);

beforeEach(() => {
  calls.length = 0;
  search = new URLSearchParams('job=j1');
  roles = ['org-admin'];
  apps = [app('a1', 'Ada', 'screening'), app('a2', 'Bo', 'withdrawn'), app('a3', 'Cy', 'hired')];
  routes = {
    'GET /health': () => ok({ status: 'ok' }),
    'GET /auth/session': () => ok({ user: { id: 'u1', displayName: 'Ada', email: 'ada@x.test', emailVerified: true }, memberships: [{ organizationId: 'org-a', roles }], activeOrganizationId: 'org-a', onboardingComplete: true }),
    'GET /orgs/org-a': () => ok({ profile: org, vacancies: [] }),
    'GET /orgs/org-a/workspace': () => ok({ organizationId: 'org-a', tier: 'growth', locations: [], departments: [], policies: [], members: [], invitations: [], workflows: [], setupChecklist: {} }),
    'GET /orgs/org-a/subscription': () => ok({ tier: 'growth', modules: ['recruitment'] }),
    'GET /orgs/org-a/recruitment/vacancies': () => ok({ items: [job], page: 1, pageSize: 100, total: 1 }),
    'GET /orgs/org-a/recruitment/applications': () => ok({ items: apps, page: 1, pageSize: 100, total: apps.length }),
    'GET /orgs/org-a/recruitment/interviews': () => ok([]),
    'GET /orgs/org-a/recruitment/shortlists': () => ok([]),
    'GET /orgs/org-a/recruitment/assessments': () => ok([]),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://localhost');
      const key = `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`;
      calls.push({ key, init });
      const h = routes[key];
      return h ? h(init, url) : fail(404, 'NOT_FOUND', 'Not found');
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());
const wrap = (ui: ReactNode) => render(<QueryProvider><AuthProvider>{ui}</AuthProvider></QueryProvider>);
const column = (name: string) => screen.getByRole('heading', { name: new RegExp(`^${name}`, 'i') }).closest('section') as HTMLElement;

describe('pipeline', () => {
  it('offers only permitted moves, confirms decisions, and moves a card only after the backend confirms', async () => {
    let release!: () => void;
    routes['POST /orgs/org-a/recruitment/applications/a1/status'] = async (init) => {
      await new Promise<void>((r) => (release = r));
      apps = apps.map((a) => (a.id === 'a1' ? { ...a, status: JSON.parse(String(init.body)).status } : a));
      return ok(apps[0]);
    };
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    wrap(<PipelinePage />);
    const select = (await screen.findByLabelText('Move Ada to stage')) as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(['screening', 'shortlisted', 'interview', 'rejected']);
    expect(within(column('withdrawn')).getByText('Bo')).toBeInTheDocument();
    expect(screen.queryByLabelText('Move Bo to stage')).toBeNull(); // withdrawn is the candidate's choice
    expect(screen.queryByLabelText('Move Cy to stage')).toBeNull(); // hired is final

    await userEvent.selectOptions(select, 'rejected');
    expect(confirm).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(writes('POST /orgs/org-a/recruitment/applications/a1/status')).toHaveLength(1));
    expect(within(column('screening')).getByText('Ada')).toBeInTheDocument(); // not moved yet
    release();
    await waitFor(() => expect(within(column('rejected')).getByText('Ada')).toBeInTheDocument());
  });

  it('a refused transition leaves the confirmed state and shows the backend message', async () => {
    routes['POST /orgs/org-a/recruitment/applications/a1/status'] = () => fail(409, 'NOT_ALLOWED_IN_STATE', 'This application changed; reload and try again');
    wrap(<PipelinePage />);
    await userEvent.selectOptions(await screen.findByLabelText('Move Ada to stage'), 'interview');
    expect(await screen.findByText('This application changed; reload and try again')).toBeInTheDocument();
    expect(within(column('screening')).getByText('Ada')).toBeInTheDocument();
    expect(writes('POST /orgs/org-a/recruitment/applications/a1/status')).toHaveLength(1);
  });

  it('view-only recruiters see stages but no move controls', async () => {
    roles = ['employee', 'manager'];
    routes['GET /orgs/org-a/subscription'] = () => fail(403, 'FORBIDDEN');
    wrap(<PipelinePage />);
    expect(await screen.findByText(/You don.t have access|Ada/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Move Ada to stage')).toBeNull();
  });

  it('an applications failure is an error, not an empty board', async () => {
    routes['GET /orgs/org-a/recruitment/applications'] = () => fail(500, 'INTERNAL');
    wrap(<PipelinePage />);
    expect(await screen.findByText(/Something went wrong|Something needs attention|temporarily unavailable/, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByText('Choose a vacancy to see its pipeline')).toBeNull();
  }, 15_000);
});

describe('vacancies', () => {
  it('shows backend totals and closes a vacancy only after confirmation', async () => {
    routes['PUT /orgs/org-a/recruitment/vacancies/j1/status'] = () => ok({ ...job, status: 'closed' });
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    wrap(<VacanciesPage />);
    expect(await screen.findByText('Open vacancies')).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(confirm).toHaveBeenCalled();
    expect(writes('PUT /orgs/org-a/recruitment/vacancies/j1/status')).toHaveLength(0);
    confirm.mockReturnValue(true);
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(writes('PUT /orgs/org-a/recruitment/vacancies/j1/status')).toHaveLength(1));
    expect(JSON.parse(String(writes('PUT /orgs/org-a/recruitment/vacancies/j1/status')[0]!.init.body))).toEqual({ status: 'closed' });
  });
});

describe('interviews and documents', () => {
  it('scheduling refuses a past time before sending anything', async () => {
    wrap(<ScheduleInterviewDialog open application={app('a1', 'Ada', 'interview') as never} job={job as never} onClose={() => undefined} />);
    const date = await screen.findByLabelText('Date');
    await userEvent.clear(date);
    await userEvent.type(date, '2020-01-01');
    await userEvent.type(screen.getByLabelText(/Interviewers/), 'Zainab');
    expect(await screen.findByText('Choose a time in the future.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Schedule' })).toBeDisabled();
    expect(calls.some((c) => c.key.includes('/interviews') && c.key.startsWith('POST'))).toBe(false);
  });

  it('fetches the applicant CV link only when asked, and shows a missing CV honestly', async () => {
    routes['GET /orgs/org-a/recruitment/applications/a1/cv'] = () => ok(null);
    const open = vi.fn(() => ({ close: vi.fn(), location: { href: '' }, opener: null }));
    vi.stubGlobal('open', open);
    wrap(<ApplicantDetail application={app('a1', 'Ada', 'screening') as never} job={job as never} />);
    const btn = await screen.findByRole('button', { name: 'Open CV' });
    expect(calls.some((c) => c.key.endsWith('/cv'))).toBe(false);
    await userEvent.click(btn);
    expect(await screen.findByText('This candidate has no CV on file.')).toBeInTheDocument();
    expect(calls.filter((c) => c.key.endsWith('/cv'))).toHaveLength(1);
  });
});
