import { describe, expect, it, vi } from 'vitest';
import { ApiError, applicationQueries, canWithdraw, createApiClient, createCandidateApplicationsService, isUncertainWrite } from '../src/api';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown, status = 200) => json({ success: true, data, message: 'OK' }, status);
const fail = (status: number, code: string) => json({ success: false, message: 'x', error: { code } }, status);
const app = (over: Record<string, unknown> = {}) => ({
  id: 'a1', jobId: 'job-1', candidateId: 'u1', candidateName: 'Ada', status: 'submitted', submittedAt: '2026-11-29T10:00:00.000Z',
  coverLetter: 'Hello there, hiring team.', fitScore: 72, history: [{ status: 'submitted', at: '2026-11-29T10:00:00.000Z' }], ...over,
});

function backend(handler: (key: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { key: string; headers: Headers }[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://x');
    const key = `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`;
    calls.push({ key: `${key}${url.search}`, headers: new Headers(init.headers) });
    if (key === 'GET /health') return ok({ status: 'ok' });
    return handler(key, init);
  }) as unknown as typeof globalThis.fetch;
  return { svc: createCandidateApplicationsService(createApiClient({ baseUrl: '/api/v1', fetch })), calls };
}
const posts = <T extends { key: string }>(calls: T[]) => calls.filter((c) => c.key.startsWith('POST /jobs/'));

describe('candidate applications: submission', () => {
  it('submits once with the cover note and idempotency key, and adapts the result', async () => {
    const { svc, calls } = backend((key, init) => {
      expect(JSON.parse(String(init.body))).toEqual({ coverLetter: 'Dear team, I would like to apply.' });
      return ok({ application: app(), xp: { award: 40, reason: 'suitable-application' } }, 201);
    });
    const r = await svc.apply('job-1', 'Dear team, I would like to apply.', { idempotencyKey: 'k-1' });
    expect(r).toMatchObject({ outcome: 'submitted', xpAward: 40, application: { id: 'a1', status: 'submitted' } });
    expect(r.application).not.toHaveProperty('simulated');
    expect(posts(calls)).toHaveLength(1);
    expect(posts(calls)[0]!.headers.get('Idempotency-Key')).toBe('k-1');
  });

  it('a duplicate (409 CONFLICT) resolves to the existing application through a read', async () => {
    const { svc, calls } = backend((key) => (key.startsWith('POST') ? fail(409, 'CONFLICT') : ok({ items: [app({ status: 'screening' })], page: 1, pageSize: 50, total: 1 })));
    expect(await svc.apply('job-1', 'Cover note long enough', { idempotencyKey: 'k' })).toMatchObject({ outcome: 'already-applied', application: { status: 'screening' } });
    expect(posts(calls)).toHaveLength(1);
    expect(calls.some((c) => c.key === 'GET /me/applications?page=1&pageSize=50')).toBe(true);
  });

  it('an uncertain outcome (dropped connection) is reconciled by reading, never by resubmitting', async () => {
    const { svc, calls } = backend((key) => (key.startsWith('POST') ? Promise.reject(new TypeError('connection reset')) : ok({ items: [app()], page: 1, pageSize: 50, total: 1 })));
    expect(await svc.apply('job-1', 'Cover note long enough', { idempotencyKey: 'k' })).toMatchObject({ outcome: 'already-applied' });
    expect(posts(calls)).toHaveLength(1);
  });

  it('a gateway 504 is uncertain too; when the read finds nothing the original error surfaces', async () => {
    const { svc, calls } = backend((key) => (key.startsWith('POST') ? fail(504, 'SERVICE_UNAVAILABLE') : ok({ items: [], page: 1, pageSize: 50, total: 0 })));
    const err = await svc.apply('job-1', 'Cover note long enough', { idempotencyKey: 'k' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(isUncertainWrite(err)).toBe(true);
    expect(posts(calls)).toHaveLength(1);
  });

  it('definite failures are not reconciled or retried (closed job, rate limit, validation)', async () => {
    for (const [status, code, category] of [[409, 'NOT_ALLOWED_IN_STATE', 'invalid-state'], [429, 'RATE_LIMITED', 'rate-limited'], [400, 'VALIDATION_FAILED', 'validation']] as const) {
      const { svc, calls } = backend(() => fail(status, code));
      await expect(svc.apply('job-1', 'Cover note long enough', { idempotencyKey: 'k' })).rejects.toMatchObject({ category });
      expect(posts(calls)).toHaveLength(1);
      expect(calls.some((c) => c.key.startsWith('GET /me/applications'))).toBe(false);
    }
  });
});

describe('candidate applications: reads and withdraw', () => {
  it('maps statuses and rejects unknown ones as a contract violation', async () => {
    const page = await backend(() => ok({ items: [app({ status: 'interview', history: [{ status: 'submitted', at: 'x' }, { status: 'bogus', at: 'y' }] })], page: 1, pageSize: 20, total: 1 })).svc.listApplications({ page: 1, pageSize: 20 });
    expect(page.items[0]).toMatchObject({ status: 'interview', history: [{ status: 'submitted' }] });
    await expect(backend(() => ok({ items: [app({ status: 'ghosted' })], page: 1, pageSize: 20, total: 1 })).svc.listApplications()).rejects.toMatchObject({ category: 'unexpected-response' });
    expect([canWithdraw('submitted'), canWithdraw('offer'), canWithdraw('hired'), canWithdraw('rejected'), canWithdraw('withdrawn')]).toEqual([true, true, false, false, false]);
  });

  it('withdraws with one POST and returns the server state', async () => {
    const { svc, calls } = backend(() => ok(app({ status: 'withdrawn' })));
    expect((await svc.withdraw('a1')).status).toBe('withdrawn');
    expect(calls.filter((c) => c.key.startsWith('POST')).map((c) => c.key)).toEqual(['POST /me/applications/a1/withdraw']);
  });

  it('interviews drop internal notes and scorecards; CV drops the short-lived URL', async () => {
    const { svc } = backend((key) =>
      key === 'GET /me/interviews'
        ? ok([{ id: 'i1', applicationId: 'a1', jobId: 'job-1', candidateId: 'u1', candidateName: 'Ada', scheduledAt: '2026-12-01T09:00:00.000Z', durationMin: 45, format: 'virtual-hq', interviewers: ['Bo'], status: 'scheduled', notes: 'internal', scorecard: [{ criterion: 'x', score: 3 }] }])
        : key === 'GET /me/cv'
          ? ok({ name: 'cv.pdf', sizeKb: 120, addedAt: '2026-11-01T00:00:00.000Z', downloadUrl: 'https://signed.example/cv' })
          : ok(null),
    );
    const [i] = await svc.listInterviews();
    expect(i).toEqual({ id: 'i1', applicationId: 'a1', jobId: 'job-1', scheduledAt: '2026-12-01T09:00:00.000Z', durationMin: 45, format: 'virtual-hq', interviewers: ['Bo'], status: 'scheduled' });
    expect(await svc.getCv()).toEqual({ name: 'cv.pdf', sizeKb: 120, addedAt: '2026-11-01T00:00:00.000Z' });
  });

  it('no CV is null, not an error; keys are user-scoped', async () => {
    const { svc } = backend(() => ok(null));
    expect(await svc.getCv()).toBeNull();
    expect(applicationQueries.applications(svc, 'u1').queryKey).not.toEqual(applicationQueries.applications(svc, 'u2').queryKey);
    expect(applicationQueries.applicationForJob(svc, 'u1', 'j').queryKey.slice(0, 5)).toEqual(applicationQueries.applications(svc, 'u1').queryKey.slice(0, 5));
  });
});
