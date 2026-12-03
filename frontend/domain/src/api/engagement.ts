/**
 * Employee engagement and workforce analytics (signed-in, API mode,
 * organisation-scoped).
 *
 * Contract facts this module relies on:
 * - Announcements have an audience: `all`, `department` (the backend shows it
 *   to that department) or `public-hq` (the only audience shown publicly).
 * - Surveys: participation state is `respondedByMe`; results are aggregates
 *   for engagement managers only, and on anonymous surveys they stay hidden
 *   until 5 responses. Scale answers are integers 1–5. Text answers in
 *   results carry no author or time.
 * - Feedback: listing needs engagement.manage; `author` is null for anonymous items.
 * - Activity RSVPs are membership ids; RSVP and cancel are idempotent PUT/DELETE.
 * - Workforce analytics are aggregates; groups under 5 people are suppressed.
 * Writes are sent once and never retried; reads that feed totals are complete.
 */
import type { Announcement, CultureInitiative, FeedbackItem, Recognition, TeamActivity } from '../types';
import type { ApiClient } from './client';
import { adaptPage } from './adapters';
import { contractViolation } from './errors';
import { queryKeys, STALE_TIME } from './query';
import type { ApiSchemas, CallOptions } from './types';
import type { Complete, Metric } from './recruitment';

type Call = Pick<CallOptions, 'signal'>;
export type AnnouncementInput = ApiSchemas['AnnouncementInput'];
export type SurveyInput = ApiSchemas['SurveyInput'];
export type ActivityInput = ApiSchemas['TeamActivityInput'];
export type InitiativeInput = ApiSchemas['CultureInitiativeInput'];
export type FeedbackInput = ApiSchemas['FeedbackInput'];
export type ApiSurvey = ApiSchemas['EngagementSurvey'];
export type SurveyAnswers = Record<string, number | string>;

export const SURVEY_SCALE = { min: 1, max: 5 } as const;
export const MIN_ANONYMOUS_RESPONSES = 5;

// ── validation (mirrors the backend) ─────────────────────────────────────
export function validateAnnouncement(a: AnnouncementInput): string | null {
  if (!a.title.trim()) return 'Give the announcement a title.';
  if (!a.body.trim()) return 'Write the announcement.';
  if (a.audience === 'department' && !a.departmentId) return 'Choose the department.';
  return null;
}
export function validateSurvey(s: SurveyInput): string | null {
  if (!s.title.trim()) return 'Give the survey a title.';
  if (s.questions.length === 0 || s.questions.length > 50) return 'Add between 1 and 50 questions.';
  if (s.questions.some((q) => !q.text.trim() || q.text.length > 300)) return 'Each question needs text (up to 300 characters).';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s.closesOn)) return 'Choose a closing date.';
  return null;
}
/** Every scale question needs a whole number 1–5; text answers are optional. */
export function validateSurveyAnswers(survey: Pick<ApiSurvey, 'questions'>, answers: SurveyAnswers): string | null {
  for (const q of survey.questions) {
    const v = answers[q.id];
    if (q.kind === 'scale' && !(typeof v === 'number' && Number.isInteger(v) && v >= SURVEY_SCALE.min && v <= SURVEY_SCALE.max)) return 'Answer every rating question (1–5).';
    if (q.kind === 'text' && v !== undefined && typeof v !== 'string') return 'Text answers must be text.';
  }
  return null;
}
export function validateRecognition(r: { toEmployeeId: string; value: string; message: string }, selfEmployeeId?: string | null): string | null {
  if (!r.toEmployeeId) return 'Choose a colleague.';
  if (selfEmployeeId && r.toEmployeeId === selfEmployeeId) return 'You can’t recognise yourself.';
  if (!r.value.trim()) return 'Choose a value.';
  if (!r.message.trim()) return 'Write a short message.';
  return null;
}
export function validateInitiative(i: InitiativeInput): string | null {
  if (!i.title.trim()) return 'Give the initiative a title.';
  if (!Number.isInteger(i.progress) || i.progress < 0 || i.progress > 100) return 'Progress must be a whole number from 0 to 100.';
  return null;
}
export const newEngagementId = (prefix: 'svy' | 'act' | 'ini') => `${prefix}-${globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`}`;

/** Metrics that carry pay data are shown only to roles that may see payroll. */
export const isPayrollMetric = (key: string) => key.startsWith('payroll');

// ── service ───────────────────────────────────────────────────────────────
export interface EngagementService {
  listAnnouncements(orgId: string, opts?: Call): Promise<Complete<Announcement>>;
  createAnnouncement(orgId: string, input: AnnouncementInput, opts?: Call): Promise<Announcement>;
  updateAnnouncement(orgId: string, id: string, input: AnnouncementInput, opts?: Call): Promise<Announcement>;
  deleteAnnouncement(orgId: string, id: string, opts?: Call): Promise<void>;
  listRecognition(orgId: string, opts?: Call): Promise<Complete<Recognition>>;
  giveRecognition(orgId: string, input: { toEmployeeId: string; value: string; message: string }, opts?: Call): Promise<Recognition>;
  react(orgId: string, id: string, opts?: Call): Promise<{ reactions: number }>;
  listSurveys(orgId: string, opts?: Call): Promise<ApiSurvey[]>;
  saveSurvey(orgId: string, id: string, input: SurveyInput, opts?: Call): Promise<ApiSurvey>;
  respond(orgId: string, surveyId: string, answers: SurveyAnswers, opts?: Call): Promise<void>;
  listFeedback(orgId: string, opts?: Call): Promise<Complete<FeedbackItem>>;
  submitFeedback(orgId: string, input: FeedbackInput, opts?: Call): Promise<FeedbackItem>;
  setFeedbackStatus(orgId: string, id: string, status: FeedbackItem['status'], opts?: Call): Promise<FeedbackItem>;
  listActivities(orgId: string, range?: { from?: string; to?: string }, opts?: Call): Promise<TeamActivity[]>;
  saveActivity(orgId: string, id: string, input: ActivityInput, opts?: Call): Promise<TeamActivity>;
  setRsvp(orgId: string, id: string, attending: boolean, opts?: Call): Promise<TeamActivity | null>;
  listInitiatives(orgId: string, opts?: Call): Promise<CultureInitiative[]>;
  saveInitiative(orgId: string, id: string, input: InitiativeInput, opts?: Call): Promise<CultureInitiative>;
  workforce(orgId: string, range?: { from?: string; to?: string }, opts?: Call): Promise<Metric[]>;
}

const SCAN_PAGE = 100;
const SCAN_MAX_PAGES = 10;
const arr = <T>(v: T[] | null | undefined, op: string): T[] => {
  if (!Array.isArray(v)) throw contractViolation(op, 'Expected an array');
  return v;
};
function adaptSurvey(s: ApiSurvey, op: string): ApiSurvey {
  if (!s || typeof s.id !== 'string' || !Array.isArray(s.questions) || typeof s.respondedByMe !== 'boolean') throw contractViolation(op, 'Survey is malformed');
  return {
    ...s,
    questions: s.questions.map((q) => ({ ...q })),
    // Aggregates only: text answers come without author or time; nothing per respondent is kept.
    results: s.results
      ? { responseCount: s.results.responseCount, questions: s.results.questions.map((q) => ({ questionId: q.questionId, average: q.average, ...(q.distribution ? { distribution: { ...q.distribution } } : {}), ...(q.textAnswers ? { textAnswers: [...q.textAnswers] } : {}) })) }
      : null,
  };
}
function adaptFeedback(f: ApiSchemas['FeedbackItem']): FeedbackItem {
  // Never surface an author for anonymous feedback, whatever the payload says.
  return { ...f, author: f.anonymous ? null : f.author ?? null } as FeedbackItem;
}

export function createEngagementService(client: ApiClient): EngagementService {
  const W = { timeoutProfile: 'auth' as const };
  const org = (orgId: string) => ({ path: { orgId } });
  async function readAll<T, D>(fetchPage: (page: number) => Promise<{ items: D[]; total: number; page: number; pageSize: number }>, adapt: (d: D) => T, op: string): Promise<Complete<T>> {
    const items: T[] = [];
    let total = 0;
    for (let p = 1; p <= SCAN_MAX_PAGES; p++) {
      const page = adaptPage(await fetchPage(p), adapt, op);
      items.push(...page.items);
      total = page.total;
      if (!page.hasNextPage) break;
    }
    return { items, total, complete: items.length >= total };
  }
  return {
    listAnnouncements(orgId, opts = {}) {
      const op = 'GET …/engagement/announcements';
      return readAll((page) => client.get('/orgs/{orgId}/engagement/announcements', { params: { ...org(orgId), query: { page, pageSize: SCAN_PAGE } }, signal: opts.signal }), (a) => ({ ...a }) as Announcement, op);
    },
    async createAnnouncement(orgId, input, opts = {}) {
      return { ...(await client.post('/orgs/{orgId}/engagement/announcements', { params: org(orgId), body: clean(input), ...W, signal: opts.signal })) } as Announcement;
    },
    async updateAnnouncement(orgId, id, input, opts = {}) {
      return { ...(await client.put('/orgs/{orgId}/engagement/announcements/{announcementId}', { params: { path: { orgId, announcementId: id } }, body: clean(input), ...W, signal: opts.signal })) } as Announcement;
    },
    async deleteAnnouncement(orgId, id, opts = {}) {
      await client.delete('/orgs/{orgId}/engagement/announcements/{announcementId}', { params: { path: { orgId, announcementId: id } }, ...W, signal: opts.signal });
    },
    listRecognition(orgId, opts = {}) {
      const op = 'GET …/engagement/recognition';
      return readAll((page) => client.get('/orgs/{orgId}/engagement/recognition', { params: { ...org(orgId), query: { page, pageSize: SCAN_PAGE } }, signal: opts.signal }), (r) => ({ ...r }) as Recognition, op);
    },
    async giveRecognition(orgId, input, opts = {}) {
      return { ...(await client.post('/orgs/{orgId}/engagement/recognition', { params: org(orgId), body: { toEmployeeId: input.toEmployeeId, value: input.value.trim(), message: input.message.trim() }, ...W, signal: opts.signal })) } as Recognition;
    },
    async react(orgId, id, opts = {}) {
      const r = await client.post('/orgs/{orgId}/engagement/recognition/{recognitionId}/reactions', { params: { path: { orgId, recognitionId: id } }, ...W, signal: opts.signal });
      return { reactions: r.reactions };
    },
    async listSurveys(orgId, opts = {}) {
      return arr(await client.get('/orgs/{orgId}/engagement/surveys', { params: org(orgId), signal: opts.signal }), 'GET …/surveys').map((s) => adaptSurvey(s, 'GET …/surveys'));
    },
    async saveSurvey(orgId, id, input, opts = {}) {
      return adaptSurvey(await client.put('/orgs/{orgId}/engagement/surveys/{surveyId}', { params: { path: { orgId, surveyId: id } }, body: { ...input, title: input.title.trim() }, ...W, signal: opts.signal }), 'PUT …/surveys/{id}');
    },
    async respond(orgId, surveyId, answers, opts = {}) {
      await client.ensureReady({ signal: opts.signal });
      await client.post('/orgs/{orgId}/engagement/surveys/{surveyId}/responses', { params: { path: { orgId, surveyId } }, body: { answers }, ...W, signal: opts.signal });
    },
    listFeedback(orgId, opts = {}) {
      const op = 'GET …/engagement/feedback';
      return readAll((page) => client.get('/orgs/{orgId}/engagement/feedback', { params: { ...org(orgId), query: { page, pageSize: SCAN_PAGE } }, signal: opts.signal }), adaptFeedback, op);
    },
    async submitFeedback(orgId, input, opts = {}) {
      return adaptFeedback(await client.post('/orgs/{orgId}/engagement/feedback', { params: org(orgId), body: { ...input, body: input.body.trim() }, ...W, signal: opts.signal }));
    },
    async setFeedbackStatus(orgId, id, status, opts = {}) {
      return adaptFeedback(await client.put('/orgs/{orgId}/engagement/feedback/{feedbackId}/status', { params: { path: { orgId, feedbackId: id } }, body: { status }, ...W, signal: opts.signal }));
    },
    async listActivities(orgId, range = {}, opts = {}) {
      return arr(await client.get('/orgs/{orgId}/engagement/activities', { params: { ...org(orgId), query: range }, signal: opts.signal }), 'GET …/activities').map((a) => ({ ...a, rsvps: [...a.rsvps] }));
    },
    async saveActivity(orgId, id, input, opts = {}) {
      return { ...(await client.put('/orgs/{orgId}/engagement/activities/{activityId}', { params: { path: { orgId, activityId: id } }, body: { ...input, title: input.title.trim() }, ...W, signal: opts.signal })) };
    },
    async setRsvp(orgId, id, attending, opts = {}) {
      const params = { path: { orgId, activityId: id } };
      if (attending) return { ...(await client.put('/orgs/{orgId}/engagement/activities/{activityId}/rsvps/me', { params, ...W, signal: opts.signal })) };
      await client.delete('/orgs/{orgId}/engagement/activities/{activityId}/rsvps/me', { params, ...W, signal: opts.signal });
      return null;
    },
    async listInitiatives(orgId, opts = {}) {
      return arr(await client.get('/orgs/{orgId}/engagement/initiatives', { params: org(orgId), signal: opts.signal }), 'GET …/initiatives').map((i) => ({ ...i }));
    },
    async saveInitiative(orgId, id, input, opts = {}) {
      return { ...(await client.put('/orgs/{orgId}/engagement/initiatives/{initiativeId}', { params: { path: { orgId, initiativeId: id } }, body: { ...input, title: input.title.trim() }, ...W, signal: opts.signal })) };
    },
    async workforce(orgId, range = {}, opts = {}) {
      return arr(await client.get('/orgs/{orgId}/analytics/workforce', { params: { ...org(orgId), query: range }, signal: opts.signal }), 'GET …/analytics/workforce').map((m) => ({ key: m.key, label: m.label, series: m.series.map((s) => ({ label: s.label, value: s.value })) }));
    },
  };
}
function clean(a: AnnouncementInput): AnnouncementInput {
  return { title: a.title.trim(), body: a.body.trim(), audience: a.audience, pinned: a.pinned, ...(a.audience === 'department' && a.departmentId ? { departmentId: a.departmentId } : {}) };
}

const k = (u: string, o: string, resource: string, params?: object) => queryKeys.org('api', u, o, resource, params);
export const engagementQueries = {
  announcements: (s: EngagementService, u: string, o: string) => ({ queryKey: k(u, o, 'eng-announcements'), queryFn: ({ signal }: { signal: AbortSignal }) => s.listAnnouncements(o, { signal }), staleTime: STALE_TIME.private }),
  recognition: (s: EngagementService, u: string, o: string) => ({ queryKey: k(u, o, 'eng-recognition'), queryFn: ({ signal }: { signal: AbortSignal }) => s.listRecognition(o, { signal }), staleTime: STALE_TIME.private }),
  surveys: (s: EngagementService, u: string, o: string) => ({ queryKey: k(u, o, 'eng-surveys'), queryFn: ({ signal }: { signal: AbortSignal }) => s.listSurveys(o, { signal }), staleTime: STALE_TIME.private }),
  feedback: (s: EngagementService, u: string, o: string) => ({ queryKey: k(u, o, 'eng-feedback'), queryFn: ({ signal }: { signal: AbortSignal }) => s.listFeedback(o, { signal }), staleTime: STALE_TIME.private }),
  activities: (s: EngagementService, u: string, o: string) => ({ queryKey: k(u, o, 'eng-activities'), queryFn: ({ signal }: { signal: AbortSignal }) => s.listActivities(o, {}, { signal }), staleTime: STALE_TIME.private }),
  initiatives: (s: EngagementService, u: string, o: string) => ({ queryKey: k(u, o, 'eng-initiatives'), queryFn: ({ signal }: { signal: AbortSignal }) => s.listInitiatives(o, { signal }), staleTime: STALE_TIME.private }),
  workforce: (s: EngagementService, u: string, o: string, range: { from?: string; to?: string }) => ({ queryKey: k(u, o, 'workforce', range), queryFn: ({ signal }: { signal: AbortSignal }) => s.workforce(o, range, { signal }), staleTime: STALE_TIME.private }),
};
