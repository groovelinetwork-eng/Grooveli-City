import { describe, expect, it, vi } from 'vitest';
import {
  createApiClient,
  createEngagementService,
  engagementQueries,
  isPayrollMetric,
  validateAnnouncement,
  validateInitiative,
  validateRecognition,
  validateSurveyAnswers,
} from '../src/api';
import { toCsv } from '../src/format';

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
  return { svc: createEngagementService(createApiClient({ baseUrl: '/api/v1', fetch })), calls };
}
const survey = (over: Record<string, unknown> = {}) => ({
  id: 'svy-1', organizationId: 'o1', title: 'Pulse', status: 'open', anonymous: true, closesOn: '2099-01-01', respondedByMe: false,
  questions: [{ id: 'q1', text: 'How are you? (1–5)', kind: 'scale' }, { id: 'q2', text: 'Ideas?', kind: 'text' }],
  results: null, ...over,
});

describe('engagement rules', () => {
  it('validates announcements, recognition, survey answers and initiatives as the backend does', () => {
    expect(validateAnnouncement({ title: 'Hi', body: 'x', audience: 'department', pinned: false })).toMatch(/department/);
    expect(validateRecognition({ toEmployeeId: 'e1', value: 'Teamwork', message: 'Thanks' }, 'e1')).toMatch(/yourself/);
    expect(validateRecognition({ toEmployeeId: 'e2', value: 'Teamwork', message: 'Thanks' }, 'e1')).toBeNull();
    const s = survey() as never;
    expect(validateSurveyAnswers(s, { q1: 6 })).toMatch(/1–5/);
    expect(validateSurveyAnswers(s, { q1: 2.5 })).toMatch(/1–5/);
    expect(validateSurveyAnswers(s, { q1: 4 })).toBeNull(); // text answers are optional
    expect(validateInitiative({ title: 'x', owner: '', progress: 101, status: 'active' })).toMatch(/0 to 100/);
    expect(isPayrollMetric('payroll-gross-per-month')).toBe(true);
    expect(isPayrollMetric('headcount')).toBe(false);
  });
});

describe('engagement service', () => {
  it('keeps survey results aggregate-only and the caller’s own participation state', async () => {
    const { svc } = backend(() => ok([survey({ respondedByMe: true, results: { responseCount: 7, respondents: ['u1', 'u2'], questions: [{ questionId: 'q1', average: 3.4, distribution: { 1: 1, 5: 6 }, responses: [{ userId: 'u1', value: 1 }] }, { questionId: 'q2', average: null, textAnswers: ['More focus time'] }] } })]));
    const [s] = await svc.listSurveys('o1');
    expect(s!.respondedByMe).toBe(true);
    expect(JSON.stringify(s!.results)).not.toMatch(/u1|u2|respondents|userId/); // nothing per respondent survives
    expect(s!.results!.questions[1]!.textAnswers).toEqual(['More focus time']);
  });

  it('never surfaces an author for anonymous feedback', async () => {
    const { svc } = backend(() => ok({ items: [{ id: 'f1', organizationId: 'o1', category: 'concern', body: 'x', at: 'x', status: 'new', anonymous: true, author: 'Leaked Name' }, { id: 'f2', organizationId: 'o1', category: 'idea', body: 'y', at: 'x', status: 'new', anonymous: false, author: 'Ada' }], page: 1, pageSize: 100, total: 2 }));
    const { items } = await svc.listFeedback('o1');
    expect(items.map((f) => (f as { author?: string | null }).author)).toEqual([null, 'Ada']);
  });

  it('answers a survey once; a duplicate (409) is surfaced, not retried', async () => {
    const { svc, calls } = backend(() => json({ success: false, message: 'You have already answered this survey', error: { code: 'CONFLICT' } }, 409));
    await expect(svc.respond('o1', 'svy-1', { q1: 4 })).rejects.toMatchObject({ category: 'conflict' });
    expect(calls.filter((c) => c.key.endsWith('/responses'))).toHaveLength(1);
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ answers: { q1: 4 } });
  });

  it('sends announcements with only the documented fields (department only for that audience)', async () => {
    const { svc, calls } = backend(() => ok({ id: 'a1', organizationId: 'o1', title: 'T', body: 'B', author: 'x', publishedAt: 'x', audience: 'all', pinned: false }, 201));
    await svc.createAnnouncement('o1', { title: ' T ', body: ' B ', audience: 'all', departmentId: 'd1', pinned: false });
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ title: 'T', body: 'B', audience: 'all', pinned: false });
  });

  it('RSVP uses PUT and cancel uses DELETE on /rsvps/me; keys are scoped by user and organisation', async () => {
    const { svc, calls } = backend((key) => (key.startsWith('PUT') ? ok({ id: 'act-1', organizationId: 'o1', title: 'x', date: '2099-01-01', location: '', kind: 'social', rsvps: ['m1'] }) : ok(null)));
    await svc.setRsvp('o1', 'act-1', true);
    await svc.setRsvp('o1', 'act-1', false);
    expect(calls.map((c) => c.key)).toEqual(['PUT /orgs/o1/engagement/activities/act-1/rsvps/me', 'DELETE /orgs/o1/engagement/activities/act-1/rsvps/me']);
    expect(engagementQueries.surveys(svc, 'u1', 'o1').queryKey).not.toEqual(engagementQueries.surveys(svc, 'u1', 'o2').queryKey);
  });
});

describe('CSV export safety (shared toCsv)', () => {
  it('neutralises formula injection in text, keeps real numbers numeric and escapes delimiters', () => {
    const csv = toCsv([{ name: '=HYPERLINK("x")', note: '\tcmd', cr: '\rrun', plus: '+1', amount: -36000, ok: true, multi: 'a,b\n"c"', blank: null }]);
    const [header, row] = csv.split('\n');
    expect(header).toBe('name,note,cr,plus,amount,ok,multi,blank');
    expect(row).toContain(`"'=HYPERLINK(""x"")"`);
    expect(row).toContain("'\tcmd");
    expect(row).toContain(`"'\rrun"`);
    expect(row).toContain("'+1");
    expect(row).toContain(',-36000,true,'); // a negative amount stays a number
    expect(csv).toContain('"a,b\n""c"""');
  });
});
