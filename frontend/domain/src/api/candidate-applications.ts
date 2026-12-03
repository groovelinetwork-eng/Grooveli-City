/**
 * Candidate application journey (signed-in, API mode): apply, history,
 * withdraw, candidate-visible interviews, CV metadata and career progress.
 *
 * Writes are sent once and never retried. When a submission's outcome is
 * unknown (timeout, dropped connection, gateway error) or the backend says the
 * candidate already applied, the outcome is reconciled through the documented
 * read `GET /me/applications` instead of submitting again.
 */
import type { Application, ApplicationStatus, CareerProgress, Interview, XpEvent } from '../types';
import type { ApiClient } from './client';
import { adaptPage } from './adapters';
import { contractViolation, isApiError } from './errors';
import { queryKeys, STALE_TIME } from './query';
import type { ApiSchemas, CallOptions, Operation, Paginated, QueryParams } from './types';

type Call = Pick<CallOptions, 'signal'>;
export type ApplicationSearch = NonNullable<QueryParams<Operation<'/me/applications', 'get'>>>;

/** A live application (the mock-only `simulated` flag does not apply). */
export type CandidateApplication = Omit<Application, 'simulated'>;
/** Interview fields a candidate may see. Interviewer notes and scorecards are internal and dropped. */
export type CandidateInterview = Omit<Interview, 'notes' | 'scorecard' | 'candidateId' | 'candidateName'>;
/** CV metadata. The short-lived download URL is deliberately not kept in the cache. */
export interface CvSummary {
  name: string;
  sizeKb: number;
  addedAt: string;
}
export interface CandidateProgress {
  progress: CareerProgress;
  events: XpEvent[];
}

export type ApplyResult =
  | { outcome: 'submitted'; application: CandidateApplication; xpAward: number }
  /** The write's outcome was unknown or a duplicate; the read found the application. */
  | { outcome: 'already-applied'; application: CandidateApplication };

/** Applications the candidate can still withdraw (backend rejects the rest with NOT_ALLOWED_IN_STATE). */
export const WITHDRAWABLE: ReadonlySet<ApplicationStatus> = new Set(['submitted', 'screening', 'shortlisted', 'interview', 'offer']);
export const canWithdraw = (status: ApplicationStatus) => WITHDRAWABLE.has(status);

/**
 * A write whose effect is unknown: timeout, dropped connection, or a gateway
 * 502/503/504 (the upstream may have applied it before the gateway gave up).
 */
export function isUncertainWrite(e: unknown): boolean {
  return isApiError(e) && (e.outcomeUnknown || e.category === 'unavailable');
}

export interface CandidateApplicationsService {
  listApplications(search?: ApplicationSearch, opts?: Call): Promise<Paginated<CandidateApplication>>;
  /** Scans the candidate's applications (bounded) for one on this job. */
  findApplicationForJob(jobId: string, opts?: Call): Promise<CandidateApplication | null>;
  apply(jobId: string, coverLetter: string, opts: Call & { idempotencyKey: string }): Promise<ApplyResult>;
  withdraw(applicationId: string, opts?: Call): Promise<CandidateApplication>;
  listInterviews(opts?: Call): Promise<CandidateInterview[]>;
  getCv(opts?: Call): Promise<CvSummary | null>;
  getProgress(opts?: Call): Promise<CandidateProgress>;
}

const STATUSES: ReadonlySet<string> = new Set(['submitted', 'screening', 'shortlisted', 'interview', 'offer', 'hired', 'rejected', 'withdrawn']);
const FORMATS: ReadonlySet<string> = new Set(['video', 'onsite', 'phone', 'virtual-hq']);
const INTERVIEW_STATUSES: ReadonlySet<string> = new Set(['scheduled', 'completed', 'cancelled']);
const SCAN_PAGE_SIZE = 50;
const SCAN_MAX_PAGES = 4;

export function adaptApplication(dto: ApiSchemas['Application'], op: string): CandidateApplication {
  if (!dto || typeof dto.id !== 'string' || typeof dto.jobId !== 'string' || !STATUSES.has(dto.status)) {
    throw contractViolation(op, 'Application is missing id, jobId or a known status');
  }
  return {
    id: dto.id,
    jobId: dto.jobId,
    candidateId: dto.candidateId,
    candidateName: dto.candidateName,
    status: dto.status,
    submittedAt: dto.submittedAt,
    coverLetter: dto.coverLetter ?? '',
    fitScore: dto.fitScore,
    history: (dto.history ?? []).filter((h) => STATUSES.has(h.status)).map((h) => ({ status: h.status, at: h.at, ...(h.note ? { note: h.note } : {}) })),
  };
}

export function adaptCandidateInterview(dto: ApiSchemas['Interview'], op: string): CandidateInterview {
  if (!dto || typeof dto.id !== 'string' || !FORMATS.has(dto.format) || !INTERVIEW_STATUSES.has(dto.status)) {
    throw contractViolation(op, 'Interview is missing id or has an unknown format/status');
  }
  return {
    id: dto.id,
    applicationId: dto.applicationId,
    jobId: dto.jobId,
    scheduledAt: dto.scheduledAt,
    durationMin: dto.durationMin,
    format: dto.format,
    interviewers: [...(dto.interviewers ?? [])],
    status: dto.status,
  };
}

export function createCandidateApplicationsService(client: ApiClient): CandidateApplicationsService {
  const op = 'GET /me/applications';
  const svc: CandidateApplicationsService = {
    async listApplications(search, opts = {}) {
      const page = await client.get('/me/applications', { params: { query: search }, signal: opts.signal });
      return adaptPage(page, (a) => adaptApplication(a, op), op);
    },
    async findApplicationForJob(jobId, opts = {}) {
      for (let p = 1; p <= SCAN_MAX_PAGES; p++) {
        const page = await svc.listApplications({ page: p, pageSize: SCAN_PAGE_SIZE }, opts);
        const hit = page.items.find((a) => a.jobId === jobId);
        if (hit) return hit;
        if (!page.hasNextPage) break;
      }
      return null;
    },
    async apply(jobId, coverLetter, opts) {
      const writeOp = 'POST /jobs/{jobId}/applications';
      await client.ensureReady({ signal: opts.signal });
      try {
        const r = await client.post('/jobs/{jobId}/applications', {
          params: { path: { jobId } },
          body: { coverLetter },
          idempotencyKey: opts.idempotencyKey,
          timeoutProfile: 'auth',
          signal: opts.signal,
        });
        return { outcome: 'submitted', application: adaptApplication(r.application, writeOp), xpAward: r.xp?.award ?? 0 };
      } catch (e) {
        const reconcile = isUncertainWrite(e) || (isApiError(e) && e.category === 'conflict');
        if (!reconcile) throw e;
        let existing: CandidateApplication | null = null;
        try {
          existing = await svc.findApplicationForJob(jobId, { signal: opts.signal });
        } catch {
          throw e; // the read failed too: the outcome stays unknown
        }
        if (existing) return { outcome: 'already-applied', application: existing };
        throw e;
      }
    },
    async withdraw(applicationId, opts = {}) {
      const r = await client.post('/me/applications/{applicationId}/withdraw', { params: { path: { applicationId } }, timeoutProfile: 'auth', signal: opts.signal });
      return adaptApplication(r, 'POST /me/applications/{applicationId}/withdraw');
    },
    async listInterviews(opts = {}) {
      const rows = await client.get('/me/interviews', { signal: opts.signal });
      if (!Array.isArray(rows)) throw contractViolation('GET /me/interviews', 'Interviews is not an array');
      return rows.map((i) => adaptCandidateInterview(i, 'GET /me/interviews'));
    },
    async getCv(opts = {}) {
      const cv = await client.get('/me/cv', { signal: opts.signal });
      if (cv == null) return null;
      if (typeof cv.name !== 'string') throw contractViolation('GET /me/cv', 'CV metadata has no name');
      return { name: cv.name, sizeKb: cv.sizeKb, addedAt: cv.addedAt };
    },
    async getProgress(opts = {}) {
      const r = await client.get('/me/progress', { signal: opts.signal });
      if (!r?.progress || typeof r.progress.level !== 'number') throw contractViolation('GET /me/progress', 'Progress is missing');
      const { xp, level, xpIntoLevel, xpForNextLevel, reputation } = r.progress;
      return { progress: { xp, level, xpIntoLevel, xpForNextLevel, reputation }, events: (r.events ?? []).map((ev) => ({ ...ev })) };
    },
  };
  return svc;
}

/** User-scoped query factories (keys include the user id; cleared on sign-out / user change). */
export const applicationQueries = {
  applications: (svc: CandidateApplicationsService, userId: string, search: ApplicationSearch = {}) => ({
    queryKey: queryKeys.user('api', userId, 'applications', search),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.listApplications(search, { signal }),
    staleTime: STALE_TIME.private,
  }),
  applicationForJob: (svc: CandidateApplicationsService, userId: string, jobId: string) => ({
    queryKey: queryKeys.user('api', userId, 'applications', { jobId }),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.findApplicationForJob(jobId, { signal }),
    staleTime: STALE_TIME.private,
  }),
  interviews: (svc: CandidateApplicationsService, userId: string) => ({
    queryKey: queryKeys.user('api', userId, 'interviews'),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.listInterviews({ signal }),
    staleTime: STALE_TIME.private,
  }),
  cv: (svc: CandidateApplicationsService, userId: string) => ({
    queryKey: queryKeys.user('api', userId, 'cv'),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.getCv({ signal }),
    staleTime: STALE_TIME.private,
  }),
  progress: (svc: CandidateApplicationsService, userId: string) => ({
    queryKey: queryKeys.user('api', userId, 'progress'),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.getProgress({ signal }),
    staleTime: STALE_TIME.private,
  }),
};
