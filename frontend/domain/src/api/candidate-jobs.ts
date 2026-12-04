/**
 * Candidate job discovery (signed-in, API mode): ranked matches, a single
 * job's explainable match, and saved jobs. Ranking is done by the backend
 * from skills, experience, location, salary, work mode, employment type and
 * qualifications only (never personality). Save/unsave are idempotent PUT/DELETE
 * and are still never retried automatically.
 */
import type { MatchResult } from '../matching';
import type { Job } from '../types';
import type { ApiClient } from './client';
import { adaptJob, adaptPage } from './adapters';
import { contractViolation } from './errors';
import { queryKeys, STALE_TIME } from './query';
import type { ApiSchemas, CallOptions, Operation, Paginated, QueryParams } from './types';

type Call = Pick<CallOptions, 'signal'>;
export type MatchSearch = NonNullable<QueryParams<Operation<'/me/job-matches', 'get'>>>;
export type MatchResultDto = ApiSchemas['MatchResult'];

export interface JobMatchEntry {
  job: Job;
  match: MatchResult;
}

export interface CandidateJobsService {
  listMatches(search?: MatchSearch, opts?: Call): Promise<Paginated<JobMatchEntry>>;
  getMatch(jobId: string, opts?: Call): Promise<MatchResult>;
  listSavedJobIds(opts?: Call): Promise<string[]>;
  setSaved(jobId: string, saved: boolean, opts?: Call): Promise<{ saved: boolean }>;
}

/** Copies the documented MatchResult field by field (the domain type is identical). */
export function adaptMatch(dto: MatchResultDto): MatchResult {
  return {
    score: dto.score,
    band: dto.band,
    constraints: dto.constraints.map((c) => ({ key: c.key, label: c.label, passed: c.passed, detail: c.detail })),
    matchedSkills: [...dto.matchedSkills],
    missingSkills: [...dto.missingSkills],
    reasons: [...dto.reasons],
    gaps: [...dto.gaps],
  };
}

export function createCandidateJobsService(client: ApiClient): CandidateJobsService {
  return {
    async listMatches(search, opts = {}) {
      const op = 'GET /me/job-matches';
      const page = await client.get('/me/job-matches', { params: { query: search }, signal: opts.signal });
      return adaptPage(page, (m) => ({ job: adaptJob(m.job, op), match: adaptMatch(m.match) }), op);
    },
    async getMatch(jobId, opts = {}) {
      return adaptMatch(await client.get('/me/job-matches/{jobId}', { params: { path: { jobId } }, signal: opts.signal }));
    },
    async listSavedJobIds(opts = {}) {
      const ids = await client.get('/me/saved-jobs', { signal: opts.signal });
      if (!Array.isArray(ids)) throw contractViolation('GET /me/saved-jobs', 'Saved jobs is not an array');
      return [...ids];
    },
    async setSaved(jobId, saved, opts = {}) {
      const r = saved
        ? await client.put('/me/saved-jobs/{jobId}', { params: { path: { jobId } }, signal: opts.signal })
        : await client.delete('/me/saved-jobs/{jobId}', { params: { path: { jobId } }, signal: opts.signal });
      return { saved: r.saved };
    },
  };
}

/** User-scoped query factories (keys include the user id; cleared on sign-out / user change). */
export const candidateQueries = {
  matches: (svc: CandidateJobsService, userId: string, search: MatchSearch = {}) => ({
    queryKey: queryKeys.user('api', userId, 'job-matches', search),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.listMatches(search, { signal }),
    staleTime: STALE_TIME.private,
  }),
  match: (svc: CandidateJobsService, userId: string, jobId: string) => ({
    queryKey: queryKeys.user('api', userId, 'job-match', { jobId }),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.getMatch(jobId, { signal }),
    staleTime: STALE_TIME.private,
  }),
  savedJobIds: (svc: CandidateJobsService, userId: string) => ({
    queryKey: queryKeys.user('api', userId, 'saved-jobs'),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.listSavedJobIds({ signal }),
    staleTime: STALE_TIME.private,
  }),
};
