/** Step 9 engagement and workforce analytics in API mode against a fake backend. */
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
  usePathname: () => '/org/engagement',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const { QueryProvider } = await import('@/components/query-provider');
const { AuthProvider } = await import('@/lib/auth/api-auth');
const { ApiSurveysPage, ApiAnalyticsPage } = await import('@/components/engagement/api-engagement-views');
const FeedbackPage = (await import('@/app/org/engagement/feedback/page')).default;
const RecognitionPage = (await import('@/app/org/engagement/recognition/page')).default;
const AnnouncementsPage = (await import('@/app/org/engagement/page')).default;

type Handler = (init: RequestInit, url: URL) => Response | Promise<Response>;
let routes: Record<string, Handler> = {};
const calls: { key: string; init: RequestInit; url: URL }[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown, status = 200) => json({ success: true, data, message: 'OK' }, status);
const fail = (status: number, code: string, message = 'x') => json({ success: false, message, error: { code } }, status);
const org = { ...ORGANIZATIONS[0]!, id: 'org-a', values: ['Teamwork', 'Ownership'] };
const avatar = { body: 0, skin: 0, hair: 0, hairColor: 0, outfit: 0, outfitColor: 0, accessory: 0 };
const emp = (id: string, name: string) => ({ id, organizationId: 'org-a', name, title: 'Analyst', departmentId: 'd1', locationId: 'l1', managerId: null, email: `${id}@x.test`, startDate: '2025-01-06', employmentType: 'full-time', status: 'active', avatar, publicDirectory: false, documents: [], lifecycleTasks: [], emergencyContact: '' });
const survey = (over: Record<string, unknown> = {}) => ({ id: 'svy-1', organizationId: 'org-a', title: 'November pulse', status: 'open', anonymous: true, closesOn: '2099-01-01', respondedByMe: false, questions: [{ id: 'q1', text: 'How is your workload? (1–5)', kind: 'scale' }, { id: 'q2', text: 'Ideas?', kind: 'text' }], results: null, ...over });
let roles: string[];
let surveys: ReturnType<typeof survey>[];
const writes = (k: string) => calls.filter((c) => c.key === k);

beforeEach(() => {
  calls.length = 0;
  roles = ['employee'];
  surveys = [survey()];
  routes = {
    'GET /health': () => ok({ status: 'ok' }),
    'GET /auth/session': () => ok({ user: { id: 'u1', displayName: 'Ada', email: 'ada@x.test', emailVerified: true }, memberships: [{ organizationId: 'org-a', roles }], activeOrganizationId: 'org-a', onboardingComplete: true }),
    'GET /orgs/org-a': () => ok({ profile: org, vacancies: [] }),
    'GET /orgs/org-a/workspace': () => ok({ organizationId: 'org-a', tier: 'growth', locations: [], departments: [{ id: 'd1', name: 'Data', headEmployeeId: null, responsibilities: '', locationId: null }], policies: [], members: [], invitations: [], workflows: [], setupChecklist: {} }),
    'GET /orgs/org-a/subscription': () => ok({ tier: 'growth', modules: ['hr', 'engagement', 'analytics'] }),
    'GET /orgs/org-a/engagement/surveys': () => ok(surveys),
    'GET /orgs/org-a/hr/employees': () => ok({ items: [emp('e1', 'Ada Self'), emp('e2', 'Tunde Bello')], page: 1, pageSize: 100, total: 2 }),
    'GET /me/employee': () => ok({ record: emp('e1', 'Ada Self'), leaveBalance: {}, leave: [], policiesToAcknowledge: [], payslips: [] }),
    'GET /orgs/org-a/engagement/recognition': () => ok({ items: [], page: 1, pageSize: 100, total: 0 }),
    'GET /orgs/org-a/engagement/announcements': () => ok({ items: [], page: 1, pageSize: 100, total: 0 }),
    'GET /orgs/org-a/engagement/activities': () => ok([]),
    'GET /orgs/org-a/engagement/initiatives': () => ok([]),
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

describe('surveys', () => {
  it('answers once on a 1–5 scale and shows the backend participation state afterwards', async () => {
    let release!: () => void;
    routes['POST /orgs/org-a/engagement/surveys/svy-1/responses'] = async () => {
      await new Promise<void>((r) => (release = r));
      surveys = [survey({ respondedByMe: true })];
      return ok(null, 201);
    };
    wrap(<ApiSurveysPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Take survey' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText('6')).toBeNull(); // backend scale is 1–5
    await userEvent.click(within(dialog).getByLabelText('4'));
    const submit = within(dialog).getByRole('button', { name: 'Submit response' });
    await userEvent.click(submit);
    await userEvent.click(submit);
    await waitFor(() => expect(writes('POST /orgs/org-a/engagement/surveys/svy-1/responses')).toHaveLength(1));
    release();
    expect(await screen.findByText('You answered')).toBeInTheDocument();
    expect(JSON.parse(String(writes('POST /orgs/org-a/engagement/surveys/svy-1/responses')[0]!.init.body))).toEqual({ answers: { q1: 4 } });
  });

  it('a duplicate answer (409) is reconciled from respondedByMe, not resubmitted', async () => {
    routes['POST /orgs/org-a/engagement/surveys/svy-1/responses'] = () => {
      surveys = [survey({ respondedByMe: true })];
      return fail(409, 'CONFLICT', 'You have already answered this survey');
    };
    wrap(<ApiSurveysPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Take survey' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByLabelText('3'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Submit response' }));
    expect(await screen.findByText('You had already answered this survey.')).toBeInTheDocument();
    expect(writes('POST /orgs/org-a/engagement/surveys/svy-1/responses')).toHaveLength(1);
  });

  it('managers see aggregate results only, and anonymous surveys stay hidden below the backend threshold', async () => {
    roles = ['hr-manager'];
    surveys = [survey({ id: 'a', title: 'Small team', results: null }), survey({ id: 'b', title: 'Company pulse', results: { responseCount: 8, questions: [{ questionId: 'q1', average: 3.6, distribution: { 3: 3, 4: 5 } }, { questionId: 'q2', average: null, textAnswers: ['More focus time'] }] } })];
    wrap(<ApiSurveysPage />);
    const [small, big] = await screen.findAllByRole('article');
    await userEvent.click(within(small!).getByRole('button', { name: 'Results' }));
    expect(await screen.findByText('Results appear once 5 people have answered')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(within(big!).getByRole('button', { name: 'Results' }));
    expect(await screen.findByText(/Average 3.6/)).toBeInTheDocument();
    expect(screen.getByText('More focus time')).toBeInTheDocument();
  });
});

describe('feedback and recognition', () => {
  it('employees submit feedback without loading the feedback list; anonymous wording is accurate', async () => {
    routes['POST /orgs/org-a/engagement/feedback'] = (init) => ok({ id: 'f1', organizationId: 'org-a', status: 'new', at: 'x', author: null, ...JSON.parse(String(init.body)) }, 201);
    wrap(<FeedbackPage />);
    expect(await screen.findByText(/your name is not stored with this feedback/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Your feedback'), 'More quiet rooms please');
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(writes('POST /orgs/org-a/engagement/feedback')).toHaveLength(1));
    expect(calls.some((c) => c.key === 'GET /orgs/org-a/engagement/feedback')).toBe(false);
    expect(JSON.parse(String(writes('POST /orgs/org-a/engagement/feedback')[0]!.init.body))).toEqual({ category: 'idea', body: 'More quiet rooms please', anonymous: true });
  });

  it('managers see an author only for named feedback', async () => {
    roles = ['hr-manager'];
    routes['GET /orgs/org-a/engagement/feedback'] = () => ok({ items: [{ id: 'f1', organizationId: 'org-a', category: 'concern', body: 'Anon text', at: '2026-11-30T10:00:00.000Z', status: 'new', anonymous: true, author: 'Should Not Show' }, { id: 'f2', organizationId: 'org-a', category: 'idea', body: 'Named text', at: '2026-11-30T10:00:00.000Z', status: 'new', anonymous: false, author: 'Tunde Bello' }], page: 1, pageSize: 100, total: 2 });
    wrap(<FeedbackPage />);
    expect(await screen.findByText(/from Tunde Bello/)).toBeInTheDocument();
    expect(screen.queryByText(/Should Not Show/)).toBeNull();
  });

  it('recognition picks recipients by employee id and never offers yourself', async () => {
    routes['POST /orgs/org-a/engagement/recognition'] = (init) => ok({ id: 'r1', organizationId: 'org-a', from: 'Ada', at: 'x', reactions: 0, ...JSON.parse(String(init.body)) }, 201);
    wrap(<RecognitionPage />);
    const select = (await screen.findByLabelText('Colleague')) as HTMLSelectElement;
    await waitFor(() => expect([...select.options].map((o) => o.textContent)).toEqual(['Tunde Bello']));
    await userEvent.type(screen.getByLabelText('Message'), 'Great handover');
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    await waitFor(() => expect(writes('POST /orgs/org-a/engagement/recognition')).toHaveLength(1));
    expect(JSON.parse(String(writes('POST /orgs/org-a/engagement/recognition')[0]!.init.body))).toEqual({ toEmployeeId: 'e2', value: 'Teamwork', message: 'Great handover' });
  });
});

describe('announcements', () => {
  it('a public announcement needs confirmation that it will be public', async () => {
    roles = ['hr-manager'];
    routes['POST /orgs/org-a/engagement/announcements'] = (init) => ok({ id: 'a1', organizationId: 'org-a', author: 'x', publishedAt: 'x', ...JSON.parse(String(init.body)) }, 201);
    const confirm = vi.fn((_message?: string) => false);
    vi.stubGlobal('confirm', confirm);
    wrap(<AnnouncementsPage />);
    await userEvent.type(await screen.findByLabelText('Title'), 'We are hiring');
    await userEvent.type(screen.getByLabelText('Message'), 'Come and see us');
    await userEvent.selectOptions(screen.getByLabelText('Audience'), 'public-hq');
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(confirm.mock.calls[0]![0]).toMatch(/Publish publicly/);
    expect(writes('POST /orgs/org-a/engagement/announcements')).toHaveLength(0);
  });
});

describe('workforce analytics', () => {
  it('shows backend aggregates and hides pay metrics from roles without payroll access', async () => {
    routes['GET /orgs/org-a/analytics/workforce'] = () => ok([{ key: 'headcount', label: 'Headcount', series: [{ label: 'current', value: 42 }] }, { key: 'payroll-gross-per-month', label: 'Payroll gross (preview, NGN)', series: [{ label: '2026-11', value: 9000000 }] }, { key: 'headcount-by-department', label: 'Headcount by department', series: [{ label: 'Data', value: 12 }] }]);
    wrap(<ApiAnalyticsPage />); // the page gate is tested elsewhere; this checks the defence in depth
    expect(await screen.findByText('42')).toBeInTheDocument();
    expect(screen.queryByText('Payroll gross (preview, NGN)')).toBeNull();
    expect(screen.getByText('Headcount by department')).toBeInTheDocument();
  });
});
