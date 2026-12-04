/**
 * Career development (signed-in, API mode): missions, skill challenges, the
 * career assessment, interview simulations, courses and achievements.
 *
 * Everything that affects progression (scores, XP, unlocks, claims, course
 * completion) is decided by the backend; the frontend only shows its answers.
 * Writes are sent once and never retried automatically.
 */
import type { DistrictId, ProfessionalOrientation } from '../types';
import type { ApiClient } from './client';
import { contractViolation } from './errors';
import { queryKeys, STALE_TIME } from './query';
import type { ApiSchemas, CallOptions } from './types';

type Call = Pick<CallOptions, 'signal'>;
export interface XpResult {
  award: number;
  reason: string;
}
export interface PublicQuestion {
  id: string;
  prompt: string;
  options: string[];
}
export interface CareerChallenge {
  id: string;
  title: string;
  skill: string;
  district: DistrictId;
  xp: number;
  questions: PublicQuestion[];
}
export interface ChallengeResult {
  score: number;
  total: number;
  xp: XpResult;
  review: { questionId: string; correct: boolean; answer: number; explanation: string }[];
}
export interface CareerMission {
  id: string;
  title: string;
  description: string;
  kind: 'career' | 'skill';
  rewardXp: number;
  district: DistrictId;
  orientations: ProfessionalOrientation[] | 'all';
  objectives: { id: string; label: string; done: boolean }[];
  claimed: boolean;
}
export interface CareerCourse {
  id: string;
  title: string;
  provider: string;
  skill: string;
  hours: number;
  modules: string[];
  xp: number;
  completedModules: number[];
}
export interface CareerAchievement {
  id: string;
  title: string;
  description: string;
  icon: string;
  unlocked: boolean;
  unlockedAt: string | null;
}

/** A mission can be claimed once, only when the backend reports every objective done. */
export const missionClaimable = (m: CareerMission) => !m.claimed && m.objectives.length > 0 && m.objectives.every((o) => o.done);

export interface CareerService {
  listChallenges(district?: DistrictId, opts?: Call): Promise<CareerChallenge[]>;
  attemptChallenge(challengeId: string, answers: number[], opts?: Call): Promise<ChallengeResult>;
  getAssessment(opts?: Call): Promise<PublicQuestion[]>;
  submitAssessment(answers: Record<string, string>, opts?: Call): Promise<XpResult>;
  recordInterviewSimulation(role: string, score: number, opts?: Call): Promise<XpResult>;
  listCourses(opts?: Call): Promise<CareerCourse[]>;
  setCourseModule(courseId: string, moduleIndex: number, done: boolean, opts?: Call): Promise<{ completed: boolean; xp: XpResult | null }>;
  listMissions(opts?: Call): Promise<CareerMission[]>;
  claimMission(missionId: string, opts?: Call): Promise<XpResult>;
  listAchievements(opts?: Call): Promise<CareerAchievement[]>;
}

const arr = <T>(v: T[] | undefined | null, op: string): T[] => {
  if (!Array.isArray(v)) throw contractViolation(op, 'Expected an array');
  return v;
};
const xp = (x: ApiSchemas['XpDecision'] | null | undefined): XpResult => ({ award: x?.award ?? 0, reason: x?.reason ?? '' });
const question = (q: ApiSchemas['QuizQuestionPublic']): PublicQuestion => ({ id: q.id, prompt: q.prompt, options: [...q.options] });

export function adaptMission(m: ApiSchemas['MissionWithProgress']): CareerMission {
  if (!m || typeof m.id !== 'string' || !Array.isArray(m.objectives)) throw contractViolation('GET /career/missions', 'Mission is malformed');
  const done = m.done ?? {};
  return {
    id: m.id,
    title: m.title,
    description: m.description,
    kind: m.kind,
    rewardXp: m.rewardXp,
    district: m.district,
    orientations: m.orientations === 'all' ? 'all' : [...m.orientations],
    // Done state comes only from the backend (keyed by objective id).
    objectives: m.objectives.map((o) => ({ id: o.id, label: o.label, done: done[o.id] === true })),
    claimed: m.claimed === true,
  };
}

export function createCareerService(client: ApiClient): CareerService {
  return {
    async listChallenges(district, opts = {}) {
      const op = 'GET /career/challenges';
      const rows = arr(await client.get('/career/challenges', { params: { query: district ? { district } : {} }, signal: opts.signal }), op);
      return rows.map((c) => ({ id: c.id, title: c.title, skill: c.skill, district: c.district, xp: c.xp, questions: arr(c.questions, op).map(question) }));
    },
    async attemptChallenge(challengeId, answers, opts = {}) {
      await client.ensureReady({ signal: opts.signal });
      const r = await client.post('/career/challenges/{challengeId}/attempts', { params: { path: { challengeId } }, body: { answers }, timeoutProfile: 'auth', signal: opts.signal });
      if (typeof r?.score !== 'number' || typeof r.total !== 'number') throw contractViolation('POST /career/challenges/{challengeId}/attempts', 'Result has no score');
      return { score: r.score, total: r.total, xp: xp(r.xp), review: (r.review ?? []).map((x) => ({ ...x })) };
    },
    async getAssessment(opts = {}) {
      return arr(await client.get('/career/assessment', { signal: opts.signal }), 'GET /career/assessment').map(question);
    },
    async submitAssessment(answers, opts = {}) {
      await client.ensureReady({ signal: opts.signal });
      const r = await client.post('/career/assessment', { body: { answers }, timeoutProfile: 'auth', signal: opts.signal });
      return xp(r?.xp);
    },
    async recordInterviewSimulation(role, score, opts = {}) {
      await client.ensureReady({ signal: opts.signal });
      const r = await client.post('/career/interview-simulations', { body: { role, score }, timeoutProfile: 'auth', signal: opts.signal });
      return xp(r?.xp);
    },
    async listCourses(opts = {}) {
      const op = 'GET /career/courses';
      return arr(await client.get('/career/courses', { signal: opts.signal }), op).map((c) => ({
        id: c.id,
        title: c.title,
        provider: c.provider,
        skill: c.skill,
        hours: c.hours,
        modules: [...arr(c.modules, op)],
        xp: c.xp,
        completedModules: [...(c.completedModules ?? [])],
      }));
    },
    async setCourseModule(courseId, moduleIndex, done, opts = {}) {
      const params = { path: { courseId, moduleIndex } };
      const r = done
        ? await client.put('/me/courses/{courseId}/modules/{moduleIndex}', { params, timeoutProfile: 'auth', signal: opts.signal })
        : await client.delete('/me/courses/{courseId}/modules/{moduleIndex}', { params, timeoutProfile: 'auth', signal: opts.signal });
      return { completed: r?.completed === true, xp: r?.xp ? xp(r.xp) : null };
    },
    async listMissions(opts = {}) {
      return arr(await client.get('/career/missions', { signal: opts.signal }), 'GET /career/missions').map(adaptMission);
    },
    async claimMission(missionId, opts = {}) {
      await client.ensureReady({ signal: opts.signal });
      const r = await client.post('/me/missions/{missionId}/claim', { params: { path: { missionId } }, timeoutProfile: 'auth', signal: opts.signal });
      return xp(r?.xp);
    },
    async listAchievements(opts = {}) {
      return arr(await client.get('/me/achievements', { signal: opts.signal }), 'GET /me/achievements').map((a) => ({
        id: a.id,
        title: a.title,
        description: a.description,
        icon: a.icon,
        unlocked: a.unlocked === true,
        unlockedAt: a.unlockedAt ?? null,
      }));
    },
  };
}

/** User-scoped query factories (missions, courses and achievements carry per-user progress). */
export const careerQueries = {
  challenges: (svc: CareerService, userId: string) => ({
    queryKey: queryKeys.user('api', userId, 'career-challenges'),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.listChallenges(undefined, { signal }),
    staleTime: STALE_TIME.private,
  }),
  assessment: (svc: CareerService, userId: string) => ({
    queryKey: queryKeys.user('api', userId, 'career-assessment'),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.getAssessment({ signal }),
    staleTime: STALE_TIME.private,
  }),
  courses: (svc: CareerService, userId: string) => ({
    queryKey: queryKeys.user('api', userId, 'career-courses'),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.listCourses({ signal }),
    staleTime: STALE_TIME.private,
  }),
  missions: (svc: CareerService, userId: string) => ({
    queryKey: queryKeys.user('api', userId, 'career-missions'),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.listMissions({ signal }),
    staleTime: STALE_TIME.private,
  }),
  achievements: (svc: CareerService, userId: string) => ({
    queryKey: queryKeys.user('api', userId, 'achievements'),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.listAchievements({ signal }),
    staleTime: STALE_TIME.private,
  }),
};
