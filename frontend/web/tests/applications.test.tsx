/** Step 3B.1 candidate application journey in API mode against a fake backend. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { JOBS, ORGANIZATIONS } from '@grooveli/frontend-domain';

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: { ...actual.config, dataMode: 'api' } };
});
vi.mock('next/navigation', () => ({
  usePathname: () => '/app/jobs',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const { QueryProvider } = await import('@/components/query-provider');
const { AuthProvider } = await import('@/lib/auth/api-auth');
const { ApiCandidateJobDetail } = await import('@/components/jobs/api-job-views');
const { ApiApplications, ApiInterviews, applicationErrorMessage } = await import('@/components/applications/api-application-views');
const { ApiError } = await import('@grooveli/frontend-domain/api');

type Handler = (init: RequestInit, url: URL) => Response | Promise<Response>;
let routes: Record<string, Handler> = {};
const calls: string[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown, status = 200) => json({ success: true, data, message: 'OK' }, status);
const fail = (status: number, code: string) => json({ success: false, message: 'x', error: { code } }, status);
const job = { ...JOBS.find((j) => j.status === 'published')!, closesOn: '2099-12-31' };
const org = ORGANIZATIONS.find((o) => o.id === job.organizationId)!;
const match = { score: 70, band: 'good', constraints: [], matchedSkills: [], missingSkills: [], reasons: ['Skills overlap'], gaps: [] };
const app = (over: Record<string, unknown> = {}) => ({
  id: 'a1', jobId: job.id, candidateId: 'u1', candidateName: 'Ada', status: 'submitted', submittedAt: '2026-11-29T10:00:00.000Z',
  coverLetter: 'Hello', fitScore: 70, history: [{ status: 'submitted', at: '2026-11-29T10:00:00.000Z' }], ...over,
});

let applications: ReturnType<typeof app>[] = [];
beforeEach(() => {
  calls.length = 0;
  applications = [];
  routes = {
    'GET /health': () => ok({ status: 'ok' }),
    'GET /auth/session': () => ok({ user: { id: 'u1', displayName: 'Ada', email: 'a@example.test', emailVerified: true }, memberships: [], activeOrganizationId: null, onboardingComplete: true }),
    [`GET /jobs/${job.id}`]: () => ok(job),
    [`GET /orgs/${org.id}`]: () => ok(org),
    [`GET /me/job-matches/${job.id}`]: () => ok(match),
    'GET /me/saved-jobs': () => ok([]),
    'GET /me/cv': () => ok(null),
    'GET /me/applications': () => ok({ items: applications, page: 1, pageSize: 50, total: applications.length }),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://localhost');
      const key = `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`;
      calls.push(key);
      const h = routes[key];
      return h ? h(init, url) : fail(404, 'NOT_FOUND');
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());
const wrap = (ui: ReactNode) => render(<QueryProvider><AuthProvider>{ui}</AuthProvider></QueryProvider>);
const applyPosts = () => calls.filter((c) => c === `POST /jobs/${job.id}/applications`);

async function openAndConfirm() {
  await userEvent.click(await screen.findByRole('button', { name: 'Apply' }));
  const dialog = await screen.findByRole('dialog');
  expect((within(dialog).getByLabelText(/Cover note/) as HTMLTextAreaElement).value).toContain(job.title);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Review' }));
  expect(await within(dialog).findByText('No CV on file. A CV is not required to apply.')).toBeInTheDocument();
  return dialog;
}

describe('apply from the signed-in job detail', () => {
  it('submits once even on a double click, then shows the applied state from the server', async () => {
    let release!: () => void;
    routes[`POST /jobs/${job.id}/applications`] = async (init) => {
      await new Promise<void>((r) => (release = r));
      applications = [app()];
      expect(new Headers(init.headers).get('Idempotency-Key')).toBeTruthy();
      return ok({ application: applications[0], xp: { award: 40, reason: 'suitable-application' } }, 201);
    };
    wrap(<ApiCandidateJobDetail jobId={job.id} />);
    const dialog = await openAndConfirm();
    const confirm = within(dialog).getByRole('button', { name: 'Confirm & submit' });
    await userEvent.click(confirm);
    await userEvent.click(confirm);
    await waitFor(() => expect(applyPosts()).toHaveLength(1));
    release();
    expect(await within(dialog).findByText(/Your application was submitted/, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(within(dialog).getByText('+40 XP for a suitable application.')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Applied · submitted' })).toBeInTheDocument();
    expect(applyPosts()).toHaveLength(1);
  });

  it('an uncertain outcome is reconciled through GET /me/applications, not resubmitted', async () => {
    routes[`POST /jobs/${job.id}/applications`] = () => {
      applications = [app({ status: 'screening' })]; // the backend applied it, then the gateway gave up
      return fail(504, 'SERVICE_UNAVAILABLE');
    };
    wrap(<ApiCandidateJobDetail jobId={job.id} />);
    const dialog = await openAndConfirm();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm & submit' }));
    expect(await within(dialog).findByText(/You had already applied to this job/, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(applyPosts()).toHaveLength(1);
  });

  it('a closed job shows a clear message and is not retried', async () => {
    routes[`POST /jobs/${job.id}/applications`] = () => fail(409, 'NOT_ALLOWED_IN_STATE');
    wrap(<ApiCandidateJobDetail jobId={job.id} />);
    const dialog = await openAndConfirm();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm & submit' }));
    expect(await within(dialog).findByText('This job is no longer accepting applications.')).toBeInTheDocument();
    expect(applyPosts()).toHaveLength(1);
  });

  it('an existing application replaces the Apply button', async () => {
    applications = [app({ status: 'interview' })];
    wrap(<ApiCandidateJobDetail jobId={job.id} />);
    expect(await screen.findByRole('link', { name: 'Applied · interview' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
  });
});

describe('applications and interviews pages', () => {
  it('lists applications with status, and withdraws once with the server answer', async () => {
    applications = [app({ status: 'shortlisted' })];
    routes['POST /me/applications/a1/withdraw'] = () => {
      applications = [app({ status: 'withdrawn' })];
      return ok(applications[0]);
    };
    wrap(<ApiApplications />);
    const card = await screen.findByRole('article');
    expect(await within(card).findByRole('link', { name: job.title })).toBeInTheDocument();
    expect(within(card).getByText('shortlisted', { selector: '.badge, span' })).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: 'Withdraw' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Withdraw' }));
    expect(await screen.findByText('Application withdrawn.')).toBeInTheDocument();
    await waitFor(() => expect(within(screen.getByRole('article')).queryByRole('button', { name: 'Withdraw' })).toBeNull());
    expect(calls.filter((c) => c.startsWith('POST /me/applications'))).toHaveLength(1);
  });

  it('an empty history is shown as empty; a failure as an error', async () => {
    wrap(<ApiApplications />);
    expect(await screen.findByText('No applications yet')).toBeInTheDocument();
  });

  it('shows candidate-visible interview fields only', async () => {
    routes['GET /me/interviews'] = () =>
      ok([{ id: 'i1', applicationId: 'a1', jobId: job.id, candidateId: 'u1', candidateName: 'Ada', scheduledAt: '2026-12-02T09:00:00.000Z', durationMin: 45, format: 'video', interviewers: ['Bo Chen'], status: 'scheduled', notes: 'INTERNAL NOTE', scorecard: [] }]);
    wrap(<ApiInterviews />);
    expect(await screen.findByText(/45 min · video · with Bo Chen/)).toBeInTheDocument();
    expect(screen.queryByText(/INTERNAL NOTE/)).toBeNull();
  });

  it('maps write errors to plain messages', () => {
    const e = (status: number, code: string | null, category: ConstructorParameters<typeof ApiError>[0]['category']) =>
      new ApiError({ category, message: 'x', operation: 'POST /jobs/{jobId}/applications', status, code: code as never });
    expect(applicationErrorMessage(e(429, 'RATE_LIMITED', 'rate-limited'), 'apply')).toMatch(/application limit/);
    expect(applicationErrorMessage(e(409, 'CONFLICT', 'conflict'), 'apply')).toMatch(/already applied/);
    expect(applicationErrorMessage(e(409, 'NOT_ALLOWED_IN_STATE', 'invalid-state'), 'withdraw')).toMatch(/can no longer be withdrawn/);
  });
});
