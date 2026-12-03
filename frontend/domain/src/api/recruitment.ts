/**
 * Employer recruitment (signed-in, API mode, organisation-scoped): vacancies,
 * applications and stage transitions, applicant CVs, interviews and
 * scorecards, talent search, shortlists, assessments and analytics.
 *
 * - Every call names the organisation; the backend authorises it.
 * - Collections used for totals are read completely (bounded paging) and say
 *   whether they are complete, so partial data is never shown as a total.
 * - Writes are sent once and never retried; vacancy creation carries an
 *   Idempotency-Key. Applicant CV download URLs are fetched on demand only.
 */
import type { Application, ApplicationStatus, Interview, Job, SkillRating, WorkMode, EmploymentType } from '../types';
import type { ApiClient } from './client';
import { adaptJob, adaptPage } from './adapters';
import { adaptApplication } from './candidate-applications';
import { contractViolation } from './errors';
import { queryKeys, STALE_TIME } from './query';
import type { ApiSchemas, CallOptions } from './types';

type Call = Pick<CallOptions, 'signal'>;
export type OrgApplication = Omit<Application, 'simulated'>;
export type JobInput = ApiSchemas['JobInput'];
export type InterviewPatch = ApiSchemas['InterviewPatch'];
export type InterviewCreate = ApiSchemas['InterviewCreate'];
export interface Complete<T> {
  items: T[];
  total: number;
  /** false when the bounded read stopped before `total` items. */
  complete: boolean;
}
export interface TalentProfile {
  id: string;
  name: string;
  headline: string;
  location: string;
  yearsExperience: number;
  skills: SkillRating[];
  expectedSalary: number;
  workModes: WorkMode[];
  employmentTypes: EmploymentType[];
  qualifications: string[];
}
export interface TalentSearch {
  page?: number;
  pageSize?: number;
  skills?: string;
  location?: string;
  minYears?: number;
  maxSalary?: number;
  workMode?: WorkMode;
}
export interface Shortlist {
  id: string;
  jobId: string;
  name: string;
  applicationIds: string[];
}
export interface RecruitmentAssessment {
  id: string;
  jobId: string;
  title: string;
  kind: 'skills-test' | 'case-study' | 'work-sample';
  questions: string[];
  results: { applicationId: string; score: number; reviewer: string }[];
}
export interface Metric {
  key: string;
  label: string;
  series: { label: string; value: number }[];
}

/** The backend's permitted employer transitions (withdrawn is the candidate's own action). */
export const APPLICATION_TRANSITIONS: Readonly<Record<ApplicationStatus, readonly ApplicationStatus[]>> = {
  submitted: ['screening', 'shortlisted', 'interview', 'rejected'],
  screening: ['shortlisted', 'interview', 'rejected'],
  shortlisted: ['screening', 'interview', 'offer', 'rejected'],
  interview: ['shortlisted', 'offer', 'rejected'],
  offer: ['hired', 'rejected'],
  hired: [],
  rejected: [],
  withdrawn: [],
};
/** Vacancy lifecycle the backend allows (published → draft only while it has no applications). */
export function vacancyTransitions(from: Job['status'], applications: number): Job['status'][] {
  if (from === 'draft') return ['published'];
  if (from === 'published') return applications === 0 ? ['closed', 'draft'] : ['closed'];
  return ['published'];
}
/** Consequential decisions that need explicit confirmation. */
export const CONFIRM_STATUSES: ReadonlySet<ApplicationStatus> = new Set(['rejected', 'offer', 'hired']);

export function toJobInput(j: Job): JobInput {
  return {
    title: j.title.trim(),
    department: j.department,
    district: j.district,
    location: j.location,
    workMode: j.workMode,
    employmentType: j.employmentType,
    level: j.level,
    minYears: j.minYears,
    salaryMin: j.salaryMin,
    salaryMax: j.salaryMax,
    skills: [...j.skills],
    requiredQualifications: [...j.requiredQualifications],
    description: j.description,
    responsibilities: [...j.responsibilities],
    closesOn: j.closesOn,
    status: j.status,
  };
}

/** Mirrors the backend's vacancy rules that can be checked before sending. */
export function validateVacancy(j: Job, today: string): string | null {
  if (j.title.trim().length < 3) return 'Enter a job title.';
  if (j.salaryMin < 0 || j.salaryMax < j.salaryMin) return 'The maximum salary must be at least the minimum.';
  if (j.skills.length === 0) return 'Add at least one skill.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(j.closesOn)) return 'Choose a closing date.';
  if (j.status === 'published' && j.closesOn < today) return 'Set a closing date today or later before publishing.';
  return null;
}

/** Interview scheduling checks (the backend requires a future time). */
export function validateInterviewTime(scheduledAt: string, durationMin: number, now = Date.now()): string | null {
  const t = Date.parse(scheduledAt);
  if (Number.isNaN(t)) return 'Choose a valid date and time.';
  if (t <= now) return 'Choose a time in the future.';
  if (!Number.isInteger(durationMin) || durationMin < 5 || durationMin > 480) return 'Duration must be between 5 and 480 minutes.';
  return null;
}

const SCAN_PAGE = 100;
const SCAN_MAX_PAGES = 20;

export interface RecruitmentService {
  listVacancies(orgId: string, opts?: Call): Promise<Complete<Job>>;
  createVacancy(orgId: string, job: Job, opts: Call & { idempotencyKey: string }): Promise<{ jobId: string }>;
  replaceVacancy(orgId: string, job: Job, opts?: Call): Promise<Job>;
  setVacancyStatus(orgId: string, jobId: string, status: Job['status'], opts?: Call): Promise<Job>;
  deleteVacancy(orgId: string, jobId: string, opts?: Call): Promise<void>;
  listApplications(orgId: string, opts?: Call): Promise<Complete<OrgApplication>>;
  setApplicationStatus(orgId: string, applicationId: string, status: ApplicationStatus, note?: string, opts?: Call): Promise<OrgApplication>;
  getApplicantCvUrl(orgId: string, applicationId: string, opts?: Call): Promise<string | null>;
  listInterviews(orgId: string, opts?: Call): Promise<Interview[]>;
  scheduleInterview(orgId: string, input: InterviewCreate, opts?: Call): Promise<{ interviewId: string }>;
  updateInterview(orgId: string, interviewId: string, patch: InterviewPatch, opts?: Call): Promise<Interview>;
  searchTalent(orgId: string, search?: TalentSearch, opts?: Call): Promise<{ items: TalentProfile[]; total: number; hasNextPage: boolean }>;
  inviteTalent(orgId: string, talentId: string, jobId: string, opts?: Call): Promise<OrgApplication>;
  listShortlists(orgId: string, opts?: Call): Promise<Shortlist[]>;
  createShortlist(orgId: string, jobId: string, name: string, applicationIds: string[], opts?: Call): Promise<Shortlist>;
  setShortlisted(orgId: string, shortlistId: string, applicationId: string, on: boolean, opts?: Call): Promise<void>;
  listAssessments(orgId: string, opts?: Call): Promise<RecruitmentAssessment[]>;
  createAssessment(orgId: string, input: { jobId: string; title: string; kind: RecruitmentAssessment['kind']; questions: string[] }, opts?: Call): Promise<RecruitmentAssessment>;
  recordAssessmentResult(orgId: string, assessmentId: string, applicationId: string, score: number, opts?: Call): Promise<RecruitmentAssessment>;
  getAnalytics(orgId: string, range?: { from?: string; to?: string }, opts?: Call): Promise<Metric[]>;
}

const arr = <T>(v: T[] | null | undefined, op: string): T[] => {
  if (!Array.isArray(v)) throw contractViolation(op, 'Expected an array');
  return v;
};
const INTERVIEW_FORMATS = new Set(['video', 'onsite', 'phone', 'virtual-hq']);
/** Employer view: includes notes and scorecards (authorised by recruitment.view on the backend). */
export function adaptOrgInterview(i: ApiSchemas['Interview'], op: string): Interview {
  if (!i || typeof i.id !== 'string' || !INTERVIEW_FORMATS.has(i.format)) throw contractViolation(op, 'Interview is malformed');
  return { ...i, interviewers: [...(i.interviewers ?? [])], notes: i.notes ?? '', scorecard: (i.scorecard ?? []).map((s) => ({ ...s })) };
}

export function createRecruitmentService(client: ApiClient): RecruitmentService {
  const W = { timeoutProfile: 'auth' as const };
  const base = (orgId: string) => ({ path: { orgId } });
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
    listVacancies(orgId, opts = {}) {
      const op = 'GET /orgs/{orgId}/recruitment/vacancies';
      return readAll((page) => client.get('/orgs/{orgId}/recruitment/vacancies', { params: { ...base(orgId), query: { page, pageSize: SCAN_PAGE, sort: '-postedOn' } }, signal: opts.signal }), (j) => adaptJob(j, op), op);
    },
    async createVacancy(orgId, job, opts) {
      await client.ensureReady({ signal: opts.signal });
      const r = await client.post('/orgs/{orgId}/recruitment/vacancies', { params: base(orgId), body: toJobInput(job), idempotencyKey: opts.idempotencyKey, ...W, signal: opts.signal });
      if (typeof r?.jobId !== 'string') throw contractViolation('POST …/vacancies', 'No job id');
      return { jobId: r.jobId };
    },
    async replaceVacancy(orgId, job, opts = {}) {
      return adaptJob(await client.put('/orgs/{orgId}/recruitment/vacancies/{jobId}', { params: { path: { orgId, jobId: job.id } }, body: toJobInput(job), ...W, signal: opts.signal }), 'PUT …/vacancies/{jobId}');
    },
    async setVacancyStatus(orgId, jobId, status, opts = {}) {
      return adaptJob(await client.put('/orgs/{orgId}/recruitment/vacancies/{jobId}/status', { params: { path: { orgId, jobId } }, body: { status }, ...W, signal: opts.signal }), 'PUT …/status');
    },
    async deleteVacancy(orgId, jobId, opts = {}) {
      await client.delete('/orgs/{orgId}/recruitment/vacancies/{jobId}', { params: { path: { orgId, jobId } }, ...W, signal: opts.signal });
    },
    listApplications(orgId, opts = {}) {
      const op = 'GET /orgs/{orgId}/recruitment/applications';
      return readAll((page) => client.get('/orgs/{orgId}/recruitment/applications', { params: { ...base(orgId), query: { page, pageSize: SCAN_PAGE } }, signal: opts.signal }), (a) => adaptApplication(a, op), op);
    },
    async setApplicationStatus(orgId, applicationId, status, note, opts = {}) {
      const body = note?.trim() ? { status, note: note.trim() } : { status };
      return adaptApplication(await client.post('/orgs/{orgId}/recruitment/applications/{applicationId}/status', { params: { path: { orgId, applicationId } }, body, ...W, signal: opts.signal }), 'POST …/status');
    },
    async getApplicantCvUrl(orgId, applicationId, opts = {}) {
      const cv = await client.get('/orgs/{orgId}/recruitment/applications/{applicationId}/cv', { params: { path: { orgId, applicationId } }, signal: opts.signal });
      if (cv == null) return null;
      if (typeof cv.downloadUrl !== 'string' || !/^https?:\/\//.test(cv.downloadUrl)) throw contractViolation('GET …/cv', 'CV download URL is missing');
      return cv.downloadUrl;
    },
    async listInterviews(orgId, opts = {}) {
      const op = 'GET /orgs/{orgId}/recruitment/interviews';
      return arr(await client.get('/orgs/{orgId}/recruitment/interviews', { params: base(orgId), signal: opts.signal }), op).map((i) => adaptOrgInterview(i, op));
    },
    async scheduleInterview(orgId, input, opts = {}) {
      await client.ensureReady({ signal: opts.signal });
      const r = await client.post('/orgs/{orgId}/recruitment/interviews', { params: base(orgId), body: input, ...W, signal: opts.signal });
      if (typeof r?.interviewId !== 'string') throw contractViolation('POST …/interviews', 'No interview id');
      return { interviewId: r.interviewId };
    },
    async updateInterview(orgId, interviewId, patch, opts = {}) {
      return adaptOrgInterview(await client.patch('/orgs/{orgId}/recruitment/interviews/{interviewId}', { params: { path: { orgId, interviewId } }, body: patch, ...W, signal: opts.signal }), 'PATCH …/interviews');
    },
    async searchTalent(orgId, search = {}, opts = {}) {
      const op = 'GET /orgs/{orgId}/recruitment/talent';
      const page = adaptPage(
        await client.get('/orgs/{orgId}/recruitment/talent', { params: { ...base(orgId), query: search }, signal: opts.signal }),
        // Only the documented professional fields are kept (no avatar or other extras).
        (t): TalentProfile => ({ id: t.id, name: t.name, headline: t.headline, location: t.location, yearsExperience: t.yearsExperience, skills: t.skills.map((s) => ({ name: s.name, level: s.level })), expectedSalary: t.expectedSalary, workModes: [...t.workModes], employmentTypes: [...t.employmentTypes], qualifications: [...t.qualifications] }),
        op,
      );
      return { items: page.items, total: page.total, hasNextPage: page.hasNextPage };
    },
    async inviteTalent(orgId, talentId, jobId, opts = {}) {
      const r = await client.post('/orgs/{orgId}/recruitment/talent/{talentId}/invitations', { params: { path: { orgId, talentId } }, body: { jobId }, ...W, signal: opts.signal });
      return adaptApplication(r.application, 'POST …/talent/{talentId}/invitations');
    },
    async listShortlists(orgId, opts = {}) {
      return arr(await client.get('/orgs/{orgId}/recruitment/shortlists', { params: base(orgId), signal: opts.signal }), 'GET …/shortlists').map((s) => ({ ...s, applicationIds: [...s.applicationIds] }));
    },
    async createShortlist(orgId, jobId, name, applicationIds, opts = {}) {
      const s = await client.post('/orgs/{orgId}/recruitment/shortlists', { params: base(orgId), body: { jobId, name, applicationIds }, ...W, signal: opts.signal });
      return { ...s, applicationIds: [...s.applicationIds] };
    },
    async setShortlisted(orgId, shortlistId, applicationId, on, opts = {}) {
      const params = { path: { orgId, shortlistId, applicationId } };
      if (on) await client.put('/orgs/{orgId}/recruitment/shortlists/{shortlistId}/applications/{applicationId}', { params, ...W, signal: opts.signal });
      else await client.delete('/orgs/{orgId}/recruitment/shortlists/{shortlistId}/applications/{applicationId}', { params, ...W, signal: opts.signal });
    },
    async listAssessments(orgId, opts = {}) {
      return arr(await client.get('/orgs/{orgId}/recruitment/assessments', { params: base(orgId), signal: opts.signal }), 'GET …/assessments').map((a) => ({ ...a, questions: [...a.questions], results: a.results.map((r) => ({ ...r })) }));
    },
    async createAssessment(orgId, input, opts = {}) {
      const a = await client.post('/orgs/{orgId}/recruitment/assessments', { params: base(orgId), body: input, ...W, signal: opts.signal });
      return { ...a, questions: [...a.questions], results: a.results.map((r) => ({ ...r })) };
    },
    async recordAssessmentResult(orgId, assessmentId, applicationId, score, opts = {}) {
      const a = await client.post('/orgs/{orgId}/recruitment/assessments/{assessmentId}/results', { params: { path: { orgId, assessmentId } }, body: { applicationId, score }, ...W, signal: opts.signal });
      return { ...a, questions: [...a.questions], results: a.results.map((r) => ({ ...r })) };
    },
    async getAnalytics(orgId, range = {}, opts = {}) {
      return arr(await client.get('/orgs/{orgId}/recruitment/analytics', { params: { ...base(orgId), query: range }, signal: opts.signal }), 'GET …/analytics').map((m) => ({ key: m.key, label: m.label, series: m.series.map((s) => ({ label: s.label, value: s.value })) }));
    },
  };
}

/** Organisation-scoped query factories (user AND organisation in every key). */
export const recruitmentQueries = {
  vacancies: (svc: RecruitmentService, userId: string, orgId: string) => ({ queryKey: queryKeys.org('api', userId, orgId, 'rec-vacancies'), queryFn: ({ signal }: { signal: AbortSignal }) => svc.listVacancies(orgId, { signal }), staleTime: STALE_TIME.private }),
  applications: (svc: RecruitmentService, userId: string, orgId: string) => ({ queryKey: queryKeys.org('api', userId, orgId, 'rec-applications'), queryFn: ({ signal }: { signal: AbortSignal }) => svc.listApplications(orgId, { signal }), staleTime: STALE_TIME.private }),
  interviews: (svc: RecruitmentService, userId: string, orgId: string) => ({ queryKey: queryKeys.org('api', userId, orgId, 'rec-interviews'), queryFn: ({ signal }: { signal: AbortSignal }) => svc.listInterviews(orgId, { signal }), staleTime: STALE_TIME.private }),
  shortlists: (svc: RecruitmentService, userId: string, orgId: string) => ({ queryKey: queryKeys.org('api', userId, orgId, 'rec-shortlists'), queryFn: ({ signal }: { signal: AbortSignal }) => svc.listShortlists(orgId, { signal }), staleTime: STALE_TIME.private }),
  assessments: (svc: RecruitmentService, userId: string, orgId: string) => ({ queryKey: queryKeys.org('api', userId, orgId, 'rec-assessments'), queryFn: ({ signal }: { signal: AbortSignal }) => svc.listAssessments(orgId, { signal }), staleTime: STALE_TIME.private }),
  talent: (svc: RecruitmentService, userId: string, orgId: string, search: TalentSearch) => ({ queryKey: queryKeys.org('api', userId, orgId, 'rec-talent', search), queryFn: ({ signal }: { signal: AbortSignal }) => svc.searchTalent(orgId, search, { signal }), staleTime: STALE_TIME.private }),
  analytics: (svc: RecruitmentService, userId: string, orgId: string, range: { from?: string; to?: string }) => ({ queryKey: queryKeys.org('api', userId, orgId, 'rec-analytics', range), queryFn: ({ signal }: { signal: AbortSignal }) => svc.getAnalytics(orgId, range, { signal }), staleTime: STALE_TIME.private }),
};
