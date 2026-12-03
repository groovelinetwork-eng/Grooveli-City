import { describe, expect, it, vi } from 'vitest';
import { adaptMission, careerQueries, createApiClient, createCareerService, missionClaimable } from '../src/api';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown) => json({ success: true, data, message: 'OK' });
const fail = (status: number, code: string) => json({ success: false, message: 'x', error: { code } }, status);
function backend(handler: (key: string, init: RequestInit) => Response) {
  const calls: { key: string; init: RequestInit }[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const u = new URL(String(input), 'http://x');
    const key = `${init.method ?? 'GET'} ${u.pathname.replace('/api/v1', '')}${u.search}`;
    if (key === 'GET /health') return ok({ status: 'ok' });
    calls.push({ key, init });
    return handler(key, init);
  }) as unknown as typeof globalThis.fetch;
  return { svc: createCareerService(createApiClient({ baseUrl: '/api/v1', fetch })), calls };
}
const mission = (done: Record<string, boolean>, claimed = false) => ({
  id: 'm1', title: 'First steps', description: 'd', kind: 'career', rewardXp: 100, district: 'tech', orientations: 'all', claimed, done,
  objectives: [{ id: 'o1', label: 'Profile', check: 'profile-complete' }, { id: 'o2', label: 'CV', check: 'cv-uploaded' }],
});

describe('career progression mapping', () => {
  it('maps mission progress only from the backend done map; claimable only when all done and unclaimed', () => {
    const partial = adaptMission(mission({ o1: true }) as never);
    expect(partial.objectives.map((o) => o.done)).toEqual([true, false]);
    expect(missionClaimable(partial)).toBe(false);
    expect(missionClaimable(adaptMission(mission({ o1: true, o2: true }) as never))).toBe(true);
    expect(missionClaimable(adaptMission(mission({ o1: true, o2: true }, true) as never))).toBe(false);
    expect(adaptMission(mission({ 'profile-complete': true }) as never).objectives[0]!.done).toBe(false); // keyed by objective id only
  });

  it('a challenge attempt is scored by the server and sent once', async () => {
    const { svc, calls } = backend(() => ok({ score: 2, total: 3, xp: { award: 40, reason: 'skill-challenge' }, review: [{ questionId: 'q1', correct: true, answer: 1, explanation: 'e' }] }));
    const r = await svc.attemptChallenge('c1', [1, 0, 2]);
    expect(r).toMatchObject({ score: 2, total: 3, xp: { award: 40 } });
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ answers: [1, 0, 2] });
    expect(calls).toHaveLength(1);
  });

  it('claims, course modules and assessment use the documented writes; failures are not retried', async () => {
    const { svc, calls } = backend((key) => (key.startsWith('POST /me/missions') ? fail(409, 'CONFLICT') : key.includes('/modules/') ? ok({ completed: key.startsWith('PUT'), xp: key.startsWith('PUT') ? { award: 60, reason: 'course' } : null }) : ok({ xp: { award: 0, reason: 'already' } })));
    await expect(svc.claimMission('m1')).rejects.toMatchObject({ category: 'conflict' });
    expect(await svc.setCourseModule('c1', 2, true)).toEqual({ completed: true, xp: { award: 60, reason: 'course' } });
    expect(await svc.setCourseModule('c1', 2, false)).toEqual({ completed: false, xp: null });
    expect(await svc.submitAssessment({ q1: 'Growth' })).toEqual({ award: 0, reason: 'already' });
    expect(calls.map((c) => c.key)).toEqual(['POST /me/missions/m1/claim', 'PUT /me/courses/c1/modules/2', 'DELETE /me/courses/c1/modules/2', 'POST /career/assessment']);
    expect(JSON.parse(String(calls[3]!.init.body))).toEqual({ answers: { q1: 'Growth' } });
  });

  it('rejects malformed lists and keys progress per user', async () => {
    await expect(backend(() => ok({ items: [] })).svc.listMissions()).rejects.toMatchObject({ category: 'unexpected-response' });
    const { svc } = backend(() => ok([]));
    expect(careerQueries.missions(svc, 'u1').queryKey).not.toEqual(careerQueries.missions(svc, 'u2').queryKey);
  });
});
