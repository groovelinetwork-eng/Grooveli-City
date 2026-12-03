import { describe, expect, it, vi } from 'vitest';
import { APPLICATION_TRANSITIONS, createApiClient, createRecruitmentService, recruitmentQueries, toJobInput, validateInterviewTime, validateVacancy, vacancyTransitions } from '../src/api';
import { createApiProxy } from '../src/api/proxy';
import { JOBS } from '../src/fixtures/jobs';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown, status = 200) => json({ success: true, data, message: 'OK' }, status);
function backend(handler: (key: string, init: RequestInit, url: URL) => Response) {
  const calls: { key: string; init: RequestInit; url: URL }[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://x');
    const key = `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`;
    if (key === 'GET /health') return ok({ status: 'ok' });
    calls.push({ key, init, url });
    return handler(key, init, url);
  }) as unknown as typeof globalThis.fetch;
  return { svc: createRecruitmentService(createApiClient({ baseUrl: '/api/v1', fetch })), calls };
}
const job = { ...JOBS[0]!, id: 'j1', status: 'draft' as const, closesOn: '2099-01-01' };
const app = (id: string, status = 'submitted') => ({ id, jobId: 'j1', candidateId: `c-${id}`, candidateName: `C ${id}`, status, submittedAt: 'x', coverLetter: '', fitScore: 60, history: [] });

describe('vacancy rules and mapping', () => {
  it('maps a Job to the documented input and checks publishing rules', () => {
    const input = toJobInput(job);
    expect(input).not.toHaveProperty('id');
    expect(input).not.toHaveProperty('organizationId');
    expect(input).not.toHaveProperty('postedOn');
    expect(validateVacancy({ ...job, status: 'published', closesOn: '2020-01-01' }, '2026-12-01')).toMatch(/closing date/);
    expect(validateVacancy({ ...job, salaryMin: 9, salaryMax: 1 }, '2026-12-01')).toMatch(/salary/);
    expect(validateVacancy(job, '2026-12-01')).toBeNull();
  });

  it('offers only the backend lifecycle and transitions', () => {
    expect(vacancyTransitions('draft', 0)).toEqual(['published']);
    expect(vacancyTransitions('published', 3)).toEqual(['closed']);
    expect(vacancyTransitions('published', 0)).toEqual(['closed', 'draft']);
    expect(vacancyTransitions('closed', 3)).toEqual(['published']);
    expect(APPLICATION_TRANSITIONS.withdrawn).toEqual([]);
    expect(APPLICATION_TRANSITIONS.offer).toEqual(['hired', 'rejected']);
  });

  it('validates interview times', () => {
    const now = Date.parse('2026-12-01T10:00:00Z');
    expect(validateInterviewTime('2026-12-01T09:00:00.000Z', 45, now)).toMatch(/future/);
    expect(validateInterviewTime('2026-12-02T09:00:00.000Z', 2, now)).toMatch(/Duration/);
    expect(validateInterviewTime('2026-12-02T09:00:00.000Z', 45, now)).toBeNull();
  });
});

describe('recruitment service', () => {
  it('creates a vacancy once with an idempotency key; transitions are not retried', async () => {
    const { svc, calls } = backend((key) =>
      key.startsWith('POST') && key.endsWith('/vacancies') ? ok({ jobId: 'j9' }, 201) : json({ success: false, message: 'Cannot move from hired to offer', error: { code: 'NOT_ALLOWED_IN_STATE' } }, 409),
    );
    expect(await svc.createVacancy('o1', job, { idempotencyKey: 'k1' })).toEqual({ jobId: 'j9' });
    expect(new Headers(calls[0]!.init.headers).get('Idempotency-Key')).toBe('k1');
    await expect(svc.setApplicationStatus('o1', 'a1', 'offer', '  ')).rejects.toMatchObject({ category: 'invalid-state', message: 'Cannot move from hired to offer' });
    expect(calls.filter((c) => c.key.endsWith('/status'))).toHaveLength(1);
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ status: 'offer' }); // blank note omitted
  });

  it('reads all application pages and reports when a list is incomplete', async () => {
    const full = backend((_k, _i, url) => ok({ items: Array.from({ length: Number(url.searchParams.get('page')) === 2 ? 50 : 100 }, (_, i) => app(`${url.searchParams.get('page')}-${i}`)), page: Number(url.searchParams.get('page')), pageSize: 100, total: 150 }));
    const all = await full.svc.listApplications('o1');
    expect(all).toMatchObject({ total: 150, complete: true });
    expect(all.items).toHaveLength(150);
    const huge = backend((_k, _i, url) => ok({ items: Array.from({ length: 100 }, (_, i) => app(`${url.searchParams.get('page')}-${i}`)), page: Number(url.searchParams.get('page')), pageSize: 100, total: 99999 }));
    expect(await huge.svc.listApplications('o1')).toMatchObject({ complete: false });
    expect(huge.calls.length).toBeLessThanOrEqual(20);
  });

  it('employer interviews keep notes and scorecards; the CV URL is read on demand', async () => {
    const { svc } = backend((key) =>
      key.endsWith('/cv') ? ok({ name: 'cv.pdf', sizeKb: 1, addedAt: 'x', downloadUrl: 'https://files.example.test/s' }) : ok([{ id: 'i1', applicationId: 'a1', jobId: 'j1', candidateId: 'c', candidateName: 'C', scheduledAt: 'x', durationMin: 30, format: 'video', interviewers: [], status: 'completed', notes: 'internal', scorecard: [{ criterion: 'x', score: 4 }] }]),
    );
    const [i] = await svc.listInterviews('o1');
    expect(i).toMatchObject({ notes: 'internal', scorecard: [{ criterion: 'x', score: 4 }] });
    expect(await svc.getApplicantCvUrl('o1', 'a1')).toBe('https://files.example.test/s');
  });

  it('keeps talent to documented professional fields and keys data by user and organisation', async () => {
    const { svc } = backend(() => ok({ items: [{ id: 't1', name: 'T', headline: 'h', location: 'L', yearsExperience: 3, skills: [{ name: 'SQL', level: 70 }], expectedSalary: 1, workModes: ['remote'], employmentTypes: ['full-time'], qualifications: [], avatar: { body: 0 }, email: 'leak@x.test' }], page: 1, pageSize: 12, total: 1 }));
    const r = await svc.searchTalent('o1', { skills: 'SQL' });
    expect(r.items[0]).not.toHaveProperty('avatar');
    expect(r.items[0]).not.toHaveProperty('email');
    expect(recruitmentQueries.applications(svc, 'u1', 'o1').queryKey).not.toEqual(recruitmentQueries.applications(svc, 'u1', 'o2').queryKey);
  });

  it('the proxy strips interview notes only for the candidate endpoint, not the employer one', async () => {
    const body = { success: true, message: 'OK', data: [{ id: 'i1', notes: 'internal', scorecard: [] }] };
    const upstream = vi.fn(async () => json(body)) as unknown as typeof fetch;
    const proxy = createApiProxy({ target: 'https://api.example.test', fetch: upstream });
    const org = await (await proxy(new Request('http://localhost:3000/api/v1/orgs/o1/recruitment/interviews'))).text();
    expect(org).toContain('internal');
    const me = await (await proxy(new Request('http://localhost:3000/api/v1/me/interviews'))).text();
    expect(me).not.toContain('internal');
  });
});
