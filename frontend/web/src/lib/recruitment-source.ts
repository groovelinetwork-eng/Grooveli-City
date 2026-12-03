'use client';

/**
 * One recruitment "source" for the existing employer recruitment pages, so the
 * same UI runs on the demo store (mock mode) or the backend (API mode).
 *
 * API mode: everything is scoped to the session's active organisation and
 * keyed by user AND organisation (cleared on switch/sign-out by Step 2's cache
 * reconciliation). Lists used for totals are read completely and expose
 * `complete`; writes are once-only per action, never retried, and followed by
 * a re-read of the affected lists (including after conflicts, so the UI shows
 * the backend's state). Nothing moves in the UI until the backend confirms.
 */
import { useRef } from 'react';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { can, DEMO_TODAY, type Application, type ApplicationStatus, type Department, type Interview, type Job, type Permission } from '@grooveli/frontend-domain';
import {
  accessFromSession,
  isUncertainWrite,
  queryKeys,
  recruitmentQueries,
  validateVacancy,
  type InterviewCreate,
  type OrgApplication,
  type RecruitmentAssessment,
  type Shortlist,
  type TalentSearch,
} from '@grooveli/frontend-domain/api';
import { config } from '@/lib/config';
import { useDemoStore } from '@/lib/store/store';
import { useCan } from '@/lib/store/selectors';
import { useOrgApplications, useOrgInterviews, useOrgJobs, useDepartments } from '@/lib/store/org-hooks';
import { getService } from '@/lib/services';
import { useAuth } from '@/lib/auth/api-auth';
import { getRecruitmentService } from '@/lib/api/runtime';
import { useOrgSource } from '@/lib/org-source';

export interface RecruitmentOps {
  saveVacancy(job: Job): Promise<{ jobId: string }>;
  setVacancyStatus(jobId: string, status: Job['status']): Promise<void>;
  deleteVacancy?(jobId: string): Promise<void>;
  moveApplication(applicationId: string, status: ApplicationStatus, note?: string): Promise<void>;
  scheduleInterview(input: InterviewCreate): Promise<{ interviewId: string }>;
  updateInterview(id: string, patch: Partial<Interview>): Promise<void>;
  inviteTalent(talentId: string, jobId: string): Promise<unknown>;
  saveShortlist(jobId: string, name: string, applicationIds: string[]): Promise<void>;
  toggleShortlist(shortlistId: string, applicationId: string): Promise<void>;
  recordAssessment(assessmentId: string, applicationId: string, score: number, reviewer: string): Promise<void>;
  createAssessment(jobId: string, title: string, kind: RecruitmentAssessment['kind'], questions: string[]): Promise<void>;
  /** API only: a fresh short-lived CV link for an application, or null. Never cached. */
  applicantCvUrl?(applicationId: string): Promise<string | null>;
}

export interface RecruitmentSource {
  mode: 'mock' | 'api';
  orgId: string | null;
  jobs: Job[];
  applications: (Application | OrgApplication)[];
  interviews: Interview[];
  shortlists: Shortlist[];
  assessments: RecruitmentAssessment[];
  departments: Department[];
  /** False when a backend list was read only partially (totals must not be shown as complete). */
  complete: boolean;
  /** API mode: the queries behind the lists, for loading/error/permission states. */
  queries: UseQueryResult<unknown>[];
  can(permission: Permission): boolean;
  today: string;
  ops: RecruitmentOps;
}

function useMockRecruitmentSource(): RecruitmentSource {
  const jobs = useOrgJobs();
  const applications = useOrgApplications();
  const interviews = useOrgInterviews();
  const shortlists = useDemoStore((s) => s.shortlists);
  const assessments = useDemoStore((s) => s.assessments);
  const departments = useDepartments();
  const canManage = useCan('recruitment.manage');
  const canView = useCan('recruitment.view');
  const svc = getService().recruitment;
  const orgId = useOrgSource().orgId;
  return {
    mode: 'mock',
    orgId,
    jobs,
    applications,
    interviews,
    shortlists,
    assessments,
    departments,
    complete: true,
    queries: [],
    can: (p) => (p === 'recruitment.manage' ? canManage : p === 'recruitment.view' ? canView : false),
    today: DEMO_TODAY,
    ops: {
      saveVacancy: (j) => svc.saveVacancy(j),
      setVacancyStatus: (id, s) => svc.setVacancyStatus(id, s),
      moveApplication: (id, s, note) => svc.moveApplication(id, s, note),
      scheduleInterview: (i) => svc.scheduleInterview(i),
      updateInterview: (id, p) => svc.updateInterview(id, p),
      inviteTalent: (t, j) => svc.inviteTalent(t, j),
      saveShortlist: (j, n, ids) => svc.saveShortlist(j, n, ids),
      toggleShortlist: (s, a) => svc.toggleShortlist(s, a),
      recordAssessment: (a, app, sc, r) => svc.recordAssessment(a, app, sc, r),
      createAssessment: (j, t, k, q) => svc.createAssessment(j, t, k, q),
    },
  };
}

function useApiRecruitmentSource(): RecruitmentSource {
  const auth = useAuth();
  const qc = useQueryClient();
  const org = useOrgSource();
  const access = accessFromSession(auth.session);
  const userId = auth.session?.user.id ?? '';
  const orgId = org.orgId;
  const svc = getRecruitmentService();
  const canView = can(access.roles as never, 'recruitment.view');
  const q = <T,>(f: { queryKey: readonly unknown[]; queryFn: (c: { signal: AbortSignal }) => Promise<T>; staleTime: number }) => ({ ...f, queryKey: [...f.queryKey], queryFn: auth.epoch.guard(f.queryFn), enabled: !!userId && !!orgId && canView });
  const vacancies = useQuery(q(recruitmentQueries.vacancies(svc, userId, orgId ?? '')));
  const applications = useQuery(q(recruitmentQueries.applications(svc, userId, orgId ?? '')));
  const interviews = useQuery(q(recruitmentQueries.interviews(svc, userId, orgId ?? '')));
  const shortlists = useQuery(q(recruitmentQueries.shortlists(svc, userId, orgId ?? '')));
  const assessments = useQuery(q(recruitmentQueries.assessments(svc, userId, orgId ?? '')));
  const busy = useRef(new Set<string>());
  const createKey = useRef<string | null>(null);

  /** Once per action key; afterwards re-read recruitment lists (and the org dashboard / public jobs when asked). */
  const write = async <R,>(key: string, scopes: string[], fn: (id: string) => Promise<R>): Promise<R> => {
    if (!orgId) throw new Error('No organisation selected.');
    if (busy.current.has(key)) throw new Error('This action is already in progress.');
    busy.current.add(key);
    try {
      return await fn(orgId);
    } finally {
      busy.current.delete(key);
      await Promise.all(scopes.map((s) => qc.invalidateQueries({ queryKey: queryKeys.org('api', userId, orgId, s) })));
      if (scopes.includes('rec-vacancies')) {
        await qc.invalidateQueries({ queryKey: queryKeys.org('api', userId, orgId, 'dashboard') });
        await qc.invalidateQueries({ predicate: (x) => x.queryKey.includes('public') }); // public job board
      }
    }
  };
  const today = new Date().toISOString().slice(0, 10); // backend dates are UTC days
  const jobs = vacancies.data?.items ?? [];

  return {
    mode: 'api',
    orgId,
    jobs,
    applications: applications.data?.items ?? [],
    interviews: interviews.data ?? [],
    shortlists: shortlists.data ?? [],
    assessments: assessments.data ?? [],
    departments: org.workspace?.departments ?? [],
    complete: (vacancies.data?.complete ?? true) && (applications.data?.complete ?? true),
    queries: [vacancies, applications, interviews, shortlists, assessments] as UseQueryResult<unknown>[],
    can: (p) => can(access.roles as never, p),
    today,
    ops: {
      async saveVacancy(job) {
        const problem = validateVacancy(job, today);
        if (problem) throw new Error(problem);
        if (!job.id) {
          createKey.current ??= globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
          try {
            const r = await write('vacancy:new', ['rec-vacancies'], (id) => svc.createVacancy(id, job, { idempotencyKey: createKey.current! }));
            createKey.current = null;
            return r;
          } catch (e) {
            if (!isUncertainWrite(e)) createKey.current = null; // a manual retry of an uncertain create reuses the key
            throw e;
          }
        }
        // Edits keep the saved status (PUT replaces the vacancy); a status change goes through the lifecycle endpoint.
        const saved = jobs.find((j) => j.id === job.id);
        const savedStatus = saved?.status ?? job.status;
        await write(`vacancy:${job.id}`, ['rec-vacancies'], (id) => svc.replaceVacancy(id, { ...job, status: savedStatus }));
        if (job.status !== savedStatus) await write(`vacancy-status:${job.id}`, ['rec-vacancies'], (id) => svc.setVacancyStatus(id, job.id, job.status));
        return { jobId: job.id };
      },
      setVacancyStatus: async (jobId, s) => void (await write(`vacancy-status:${jobId}`, ['rec-vacancies'], (id) => svc.setVacancyStatus(id, jobId, s))),
      deleteVacancy: (jobId) => write(`vacancy-del:${jobId}`, ['rec-vacancies'], (id) => svc.deleteVacancy(id, jobId)),
      moveApplication: async (appId, s, note) => void (await write(`app:${appId}`, ['rec-applications', 'dashboard'], (id) => svc.setApplicationStatus(id, appId, s, note))),
      scheduleInterview: (input) => write(`interview:${input.applicationId}`, ['rec-interviews', 'rec-applications'], (id) => svc.scheduleInterview(id, input)),
      updateInterview: async (iid, p) => {
        const patch = { ...(p.status ? { status: p.status } : {}), ...(p.notes !== undefined ? { notes: p.notes } : {}), ...(p.scorecard ? { scorecard: p.scorecard } : {}), ...(p.scheduledAt ? { scheduledAt: p.scheduledAt } : {}) };
        await write(`interview-upd:${iid}`, ['rec-interviews'], (id) => svc.updateInterview(id, iid, patch));
      },
      inviteTalent: (talentId, jobId) => write(`talent:${talentId}:${jobId}`, ['rec-applications'], (id) => svc.inviteTalent(id, talentId, jobId)),
      saveShortlist: async (jobId, name, ids) => void (await write(`shortlist:new:${jobId}`, ['rec-shortlists'], (id) => svc.createShortlist(id, jobId, name, ids))),
      toggleShortlist: async (slId, appId) => {
        const list = shortlists.data?.find((s) => s.id === slId);
        const on = !(list?.applicationIds.includes(appId) ?? false);
        await write(`shortlist:${slId}:${appId}`, ['rec-shortlists'], (id) => svc.setShortlisted(id, slId, appId, on));
      },
      recordAssessment: async (asm, appId, score) => void (await write(`assessment:${asm}:${appId}`, ['rec-assessments'], (id) => svc.recordAssessmentResult(id, asm, appId, score))),
      createAssessment: async (jobId, title, kind, questions) => void (await write('assessment:new', ['rec-assessments'], (id) => svc.createAssessment(id, { jobId, title, kind, questions }))),
      applicantCvUrl: (appId) => (orgId ? svc.getApplicantCvUrl(orgId, appId) : Promise.resolve(null)),
    },
  };
}

export const useRecruitmentSource: () => RecruitmentSource = config.dataMode === 'api' ? useApiRecruitmentSource : useMockRecruitmentSource;

/** Talent search (API mode). */
export function useApiTalent(search: TalentSearch, enabled = true) {
  const auth = useAuth();
  const userId = auth.session?.user.id ?? '';
  const orgId = accessFromSession(auth.session).activeMembership?.organizationId ?? '';
  const f = recruitmentQueries.talent(getRecruitmentService(), userId, orgId, search);
  return useQuery({ ...f, queryKey: [...f.queryKey], queryFn: auth.epoch.guard(f.queryFn), enabled: !!userId && !!orgId && enabled });
}

/** Recruitment analytics (API mode). */
export function useApiRecruitmentAnalytics(range: { from?: string; to?: string }) {
  const auth = useAuth();
  const userId = auth.session?.user.id ?? '';
  const orgId = accessFromSession(auth.session).activeMembership?.organizationId ?? '';
  const f = recruitmentQueries.analytics(getRecruitmentService(), userId, orgId, range);
  return useQuery({ ...f, queryKey: [...f.queryKey], queryFn: auth.epoch.guard(f.queryFn), enabled: !!userId && !!orgId });
}
