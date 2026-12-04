'use client';

/**
 * Signed-in candidate application journey (API mode). Queries are user-scoped
 * and epoch-guarded. Submissions and withdrawals are sent once (never retried);
 * a second submission is blocked while one is pending, and caches change only
 * after the server confirmed (or a read reconciled) the outcome.
 */
import { useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { applicationQueries, isApiError, isUncertainWrite, queryKeys, type ApplicationSearch, type CandidateApplication } from '@grooveli/frontend-domain/api';
import { useAuth } from '@/lib/auth/api-auth';
import { getCandidateApplicationsService } from './runtime';

const svc = () => getCandidateApplicationsService();
function useUserId() {
  return useAuth().session?.user.id ?? null;
}

function useUserQuery<T>(make: (userId: string) => { queryKey: readonly unknown[]; queryFn: (c: { signal: AbortSignal }) => Promise<T>; staleTime: number }, enabled = true) {
  const auth = useAuth();
  const userId = useUserId();
  const q = make(userId ?? '');
  return useQuery({ ...q, queryKey: [...q.queryKey], queryFn: auth.epoch.guard(q.queryFn), enabled: !!userId && enabled });
}

export const useApplications = (search: ApplicationSearch = {}) => useUserQuery((u) => applicationQueries.applications(svc(), u, search));
export const useApplicationForJob = (jobId: string | null | undefined) => useUserQuery((u) => applicationQueries.applicationForJob(svc(), u, jobId ?? ''), !!jobId);
export const useInterviews = () => useUserQuery((u) => applicationQueries.interviews(svc(), u));
export const useCv = () => useUserQuery((u) => applicationQueries.cv(svc(), u));
export const useProgress = () => useUserQuery((u) => applicationQueries.progress(svc(), u));

/** After a confirmed change: put the application in place, then refetch the affected lists. */
function useReconcile() {
  const qc = useQueryClient();
  const userId = useUserId();
  return (app: CandidateApplication, extra: string[] = []) => {
    if (!userId) return;
    qc.setQueryData(applicationQueries.applicationForJob(svc(), userId, app.jobId).queryKey, app);
    for (const scope of ['applications', ...extra]) void qc.invalidateQueries({ queryKey: queryKeys.user('api', userId, scope) });
  };
}

function newKey() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function useApplyToJob(jobId: string) {
  const auth = useAuth();
  const reconcile = useReconcile();
  // One idempotency key per user attempt; kept while the attempt is pending.
  const key = useRef<string | null>(null);
  const inFlight = useRef(false);
  const m = useMutation({
    retry: false,
    mutationFn: (coverLetter: string) => svc().apply(jobId, coverLetter, { idempotencyKey: (key.current ??= newKey()) }),
    onSuccess: (r) => {
      key.current = null;
      reconcile(r.application, ['progress', 'job-matches']);
    },
    onError: (e) => {
      // Unknown outcome: a manual retry reuses the same key so the backend can de-duplicate it.
      if (!isUncertainWrite(e)) key.current = null;
      if (isApiError(e) && e.category === 'unauthenticated') void auth.refresh();
    },
  });
  return {
    ...m,
    /** Ignored while a submission is pending, so a double click never sends two. */
    submit: (coverLetter: string) => {
      if (inFlight.current) return; // a ref, so two clicks in the same frame still send one
      inFlight.current = true;
      m.mutate(coverLetter, { onSettled: () => void (inFlight.current = false) });
    },
  };
}

export function useWithdrawApplication() {
  const auth = useAuth();
  const qc = useQueryClient();
  const userId = useUserId();
  const reconcile = useReconcile();
  return useMutation({
    retry: false,
    mutationFn: (applicationId: string) => svc().withdraw(applicationId),
    onSuccess: (app) => reconcile(app, ['interviews']),
    onError: (e) => {
      if (isApiError(e) && e.category === 'unauthenticated') void auth.refresh();
      // e.g. already withdrawn or decided elsewhere: show the server's current state
      else if (userId) void qc.invalidateQueries({ queryKey: queryKeys.user('api', userId, 'applications') });
    },
  });
}
