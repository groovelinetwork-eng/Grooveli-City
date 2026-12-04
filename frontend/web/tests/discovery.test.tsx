/** Step 3A job and company discovery in API mode against a fake backend. */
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
const { ApiJobListing, ApiCandidateJobs, ApiPublicJobDetail, ApiCompanies, toJobSearch } = await import('@/components/jobs/api-job-views');
const { EMPTY_FILTERS } = await import('@/components/jobs/job-components');

type Handler = (init: RequestInit, url: URL) => Response | Promise<Response>;
let routes: Record<string, Handler> = {};
const calls: string[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown) => json({ success: true, data, message: 'OK' });
const page = <T,>(items: T[], total = items.length, p = 1, size = 12) => ok({ items, page: p, pageSize: size, total });
const published = JOBS.filter((j) => j.status === 'published');
const match = { score: 70, band: 'good', constraints: [], matchedSkills: [], missingSkills: [], reasons: ['Skills overlap'], gaps: [] };

beforeEach(() => {
  calls.length = 0;
  routes = {
    'GET /health': () => ok({ status: 'ok' }),
    'GET /orgs': () => page(ORGANIZATIONS, ORGANIZATIONS.length, 1, 100),
    'GET /auth/session': () => ok({ user: { id: 'u1', displayName: 'Ada', email: 'a@example.test', emailVerified: true }, memberships: [], activeOrganizationId: null, onboardingComplete: true }),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://localhost');
      const key = `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`;
      calls.push(`${key}${url.search}`);
      const h = routes[key];
      return h ? h(init, url) : json({ success: false, message: 'Not found', error: { code: 'NOT_FOUND' } }, 404);
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());
const wrap = (ui: ReactNode) => render(<QueryProvider><AuthProvider>{ui}</AuthProvider></QueryProvider>);

describe('job listing (API mode)', () => {
  it('maps UI filters to the documented query', () => {
    expect(toJobSearch({ ...EMPTY_FILTERS, q: ' data ', district: 'tech', workMode: 'remote', type: 'contract', level: 'senior', minSalary: 400000, sort: 'salary' }, 2)).toEqual({
      page: 2,
      pageSize: 12,
      q: 'data',
      district: 'tech',
      workMode: 'remote',
      employmentType: 'contract',
      level: 'senior',
      minSalary: 400000,
      sort: '-salaryMax',
    });
    expect(toJobSearch(EMPTY_FILTERS, 1)).toMatchObject({ q: undefined, minSalary: undefined, sort: '-postedOn' });
  });

  it('shows backend jobs with company names, paginates, and shows an honest empty state', async () => {
    routes['GET /jobs'] = (_i, url) => (url.searchParams.get('district') === 'finance' ? page([]) : page(published.slice(0, 12), 20, Number(url.searchParams.get('page') ?? 1)));
    wrap(<ApiJobListing detailHref={(id) => `/opportunities/${id}`} />);
    expect(await screen.findByText('20 opportunities')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
    const firstOrg = ORGANIZATIONS.find((o) => o.id === published[0]!.organizationId)!;
    expect((await screen.findAllByText(new RegExp(firstOrg.name))).length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('button', { name: /Next/ }));
    await waitFor(() => expect(calls.some((c) => c.startsWith('GET /jobs') && c.includes('page=2'))).toBe(true));
    await userEvent.selectOptions(screen.getByLabelText('District'), 'finance');
    expect(await screen.findByText('No jobs match these filters')).toBeInTheDocument();
    expect(calls.filter((c) => c.includes('district=finance')).every((c) => c.includes('page=1'))).toBe(true); // filters reset paging
  });

  it('a failure is shown as an error, never as "no jobs"', async () => {
    routes['GET /jobs'] = () => json({ success: false, message: 'x', error: { code: 'INTERNAL' } }, 500);
    wrap(<ApiJobListing detailHref={(id) => `/opportunities/${id}`} />);
    expect(await screen.findByText('Something went wrong on our side. Please try again later.', {}, { timeout: 8000 }).catch(() => screen.findByText(/Service temporarily unavailable|Something needs attention/))).toBeInTheDocument();
    expect(screen.queryByText('No jobs match these filters')).toBeNull();
  }, 15_000);

  it('public job detail shows not-found for an unknown job', async () => {
    wrap(<ApiPublicJobDetail jobId="nope" />);
    expect(await screen.findByText("This job isn't available")).toBeInTheDocument();
  });

  it('companies list comes from GET /orgs', async () => {
    routes['GET /orgs'] = () => page(ORGANIZATIONS.slice(0, 3), 3);
    wrap(<ApiCompanies />);
    expect(await screen.findByText(ORGANIZATIONS[0]!.name)).toBeInTheDocument();
  });
});

describe('candidate jobs (API mode)', () => {
  it('shows ranked matches with fit, and saves once through PUT (no automatic retry)', async () => {
    const saved = new Set<string>();
    let failNext = false;
    routes['GET /me/job-matches'] = () => page([{ job: published[0], match }], 1);
    routes['GET /me/saved-jobs'] = () => ok([...saved]);
    routes[`PUT /me/saved-jobs/${published[0]!.id}`] = () => {
      if (failNext) return json({ success: false, message: 'x', error: { code: 'INTERNAL' } }, 500);
      saved.add(published[0]!.id);
      return ok({ saved: true });
    };
    routes[`DELETE /me/saved-jobs/${published[0]!.id}`] = () => (saved.delete(published[0]!.id), ok({ saved: false }));
    wrap(<ApiCandidateJobs />);
    expect(await screen.findByText('70% fit')).toBeInTheDocument();
    const card = screen.getByRole('article');
    await userEvent.click(within(card).getByRole('button', { name: /^Save / }));
    expect(await within(card).findByRole('button', { name: /^Unsave / })).toBeInTheDocument();
    expect(calls.filter((c) => c.startsWith('PUT /me/saved-jobs'))).toHaveLength(1);
    expect(screen.getByRole('tab', { name: 'Saved (1)' })).toBeInTheDocument();

    await userEvent.click(within(card).getByRole('button', { name: /^Unsave / }));
    expect(await within(card).findByRole('button', { name: /^Save / })).toBeInTheDocument();
    failNext = true;
    await userEvent.click(within(card).getByRole('button', { name: /^Save / }));
    expect(await screen.findByText('Saving failed. Please try again.')).toBeInTheDocument();
    expect(calls.filter((c) => c.startsWith('PUT /me/saved-jobs'))).toHaveLength(2); // the failed save was not retried
  });

  it('shows the backend reason when matches cannot be computed (e.g. no profile)', async () => {
    routes['GET /me/job-matches'] = () => json({ success: false, message: 'Complete your profile first', error: { code: 'NOT_FOUND' } }, 404);
    routes['GET /me/saved-jobs'] = () => ok([]);
    wrap(<ApiCandidateJobs />);
    expect(await screen.findByText(/Not found/)).toBeInTheDocument();
    expect(screen.queryByText('No recommendations yet')).toBeNull();
  });
});
