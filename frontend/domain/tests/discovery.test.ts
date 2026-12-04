import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient, createApiServices, createCandidateJobsService, createMockServices, candidateQueries } from '../src/api';
import { JOBS } from '../src/fixtures/jobs';
import { ORGANIZATIONS } from '../src/fixtures/orgs';
import { PUBLIC_HQS } from '../src/public';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown) => json({ success: true, data, message: 'OK' });
function backend(handler: (method: string, url: URL) => Response) {
  const calls: string[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://x');
    calls.push(`${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}${url.search}`);
    return handler(init.method ?? 'GET', url);
  }) as unknown as typeof globalThis.fetch;
  return { client: createApiClient({ baseUrl: '/api/v1', fetch }), calls };
}
const job = JOBS.find((j) => j.status === 'published')!;
const match = { score: 82, band: 'excellent', constraints: [{ key: 'location', label: 'Location', passed: true, detail: 'Lagos' }], matchedSkills: ['SQL'], missingSkills: ['dbt'], reasons: ['Skills overlap'], gaps: ['dbt'] };

describe('public discovery services', () => {
  it('lists organisations and events with documented query params and adapts pages', async () => {
    const { client, calls } = backend((_m, url) =>
      url.pathname.endsWith('/orgs')
        ? ok({ items: [ORGANIZATIONS[0]], page: 1, pageSize: 12, total: 9 })
        : ok({ items: [], page: 1, pageSize: 3, total: 0 }),
    );
    const svc = createApiServices(client);
    const orgs = await svc.catalog.listOrganizations({ q: 'kes', district: 'tech', page: 1, pageSize: 12 });
    expect(orgs).toMatchObject({ total: 9, hasNextPage: false }); // 9 fit on one page of 12
    expect(orgs.items[0]!.id).toBe(ORGANIZATIONS[0]!.id);
    const events = await svc.catalog.listEvents({ pageSize: 3, from: '2026-11-29' });
    expect(events.items).toEqual([]); // empty stays empty, not an error
    expect(calls).toEqual(['GET /orgs?q=kes&district=tech&page=1&pageSize=12', 'GET /social/events?pageSize=3&from=2026-11-29']);
  });

  it('passes job filters, sorting and pagination to GET /jobs', async () => {
    const { client, calls } = backend(() => ok({ items: [job], page: 2, pageSize: 12, total: 13 }));
    const page = await createApiServices(client).catalog.listJobs({ q: 'data', district: 'tech', workMode: 'remote', employmentType: 'full-time', level: 'mid', minSalary: 500000, sort: '-salaryMax', page: 2, pageSize: 12 });
    expect(page.hasNextPage).toBe(false);
    expect(calls[0]).toBe('GET /jobs?q=data&district=tech&workMode=remote&employmentType=full-time&level=mid&minSalary=500000&sort=-salaryMax&page=2&pageSize=12');
  });

  it('reads the public HQ projection for company announcements', async () => {
    const { client } = backend(() => ok(PUBLIC_HQS[0]));
    const hq = await createApiServices(client).city.getHq(PUBLIC_HQS[0]!.organization.id);
    expect(hq.organization.id).toBe(PUBLIC_HQS[0]!.organization.id);
    expect(JSON.stringify(hq)).not.toContain('"email"');
  });

  it('mock implementations filter and page fixtures without HTTP', async () => {
    const svc = createMockServices();
    const orgs = await svc.catalog.listOrganizations({ pageSize: 2 });
    expect(orgs.items).toHaveLength(2);
    expect(orgs.total).toBe(ORGANIZATIONS.length);
    await expect(svc.city.getHq('missing-org')).rejects.toMatchObject({ category: 'not-found' });
  });
});

describe('candidate job discovery', () => {
  it('adapts ranked matches and a single explainable match', async () => {
    const { client, calls } = backend((_m, url) =>
      url.pathname.endsWith('/job-matches') ? ok({ items: [{ job, match }], page: 1, pageSize: 12, total: 1 }) : ok(match),
    );
    const svc = createCandidateJobsService(client);
    const page = await svc.listMatches({ page: 1, pageSize: 12 });
    expect(page.items[0]).toMatchObject({ job: { id: job.id }, match: { score: 82, band: 'excellent', missingSkills: ['dbt'] } });
    expect(await svc.getMatch(job.id)).toEqual(match);
    expect(calls).toEqual(['GET /me/job-matches?page=1&pageSize=12', `GET /me/job-matches/${job.id}`]);
  });

  it('saves with PUT and removes with DELETE, returning the server answer', async () => {
    const { client, calls } = backend((m) => ok({ saved: m === 'PUT' }));
    const svc = createCandidateJobsService(client);
    expect(await svc.setSaved('job-1', true)).toEqual({ saved: true });
    expect(await svc.setSaved('job-1', false)).toEqual({ saved: false });
    expect(calls).toEqual(['PUT /me/saved-jobs/job-1', 'DELETE /me/saved-jobs/job-1']);
  });

  it('reads saved job ids and rejects a malformed answer', async () => {
    expect(await createCandidateJobsService(backend(() => ok(['a', 'b'])).client).listSavedJobIds()).toEqual(['a', 'b']);
    await expect(createCandidateJobsService(backend(() => ok({ ids: [] })).client).listSavedJobIds()).rejects.toBeInstanceOf(ApiError);
  });

  it('surfaces errors (e.g. no profile yet) instead of an empty list', async () => {
    const svc = createCandidateJobsService(backend(() => json({ success: false, message: 'Complete your profile first', error: { code: 'NOT_FOUND' } }, 404)).client);
    await expect(svc.listMatches()).rejects.toMatchObject({ category: 'not-found', message: 'Complete your profile first' });
  });

  it('keys candidate data by user so one person never sees another’s', () => {
    const svc = createCandidateJobsService(backend(() => ok([])).client);
    expect(candidateQueries.savedJobIds(svc, 'u1').queryKey).toEqual(['grooveli', 'api', 'user', 'u1', 'saved-jobs']);
    expect(candidateQueries.matches(svc, 'u1').queryKey).not.toEqual(candidateQueries.matches(svc, 'u2').queryKey);
  });
});
