'use client';

/**
 * Signed-in candidate job discovery (API mode). Queries are keyed by the
 * user id and guarded by the session epoch, so nothing survives sign-out or a
 * user change. Save/unsave are never retried automatically and update the
 * saved list only from the server's answer.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { candidateQueries, type MatchSearch } from '@grooveli/frontend-domain/api';
import { useAuth } from '@/lib/auth/api-auth';
import { getCandidateJobsService } from './runtime';

function useUserId() {
  return useAuth().session?.user.id ?? null;
}

export function useJobMatches(search: MatchSearch = {}) {
  const auth = useAuth();
  const userId = useUserId();
  const q = candidateQueries.matches(getCandidateJobsService(), userId ?? '', search);
  return useQuery({ ...q, queryFn: auth.epoch.guard(q.queryFn), enabled: !!userId });
}

export function useJobMatch(jobId: string | null | undefined) {
  const auth = useAuth();
  const userId = useUserId();
  const q = candidateQueries.match(getCandidateJobsService(), userId ?? '', jobId ?? '');
  return useQuery({ ...q, queryFn: auth.epoch.guard(q.queryFn), enabled: !!userId && !!jobId });
}

export function useSavedJobIds() {
  const auth = useAuth();
  const userId = useUserId();
  const q = candidateQueries.savedJobIds(getCandidateJobsService(), userId ?? '');
  return useQuery({ ...q, queryFn: auth.epoch.guard(q.queryFn), enabled: !!userId });
}

export function useToggleSavedJob() {
  const auth = useAuth();
  const qc = useQueryClient();
  const userId = useUserId();
  return useMutation({
    mutationFn: ({ jobId, save }: { jobId: string; save: boolean }) => getCandidateJobsService().setSaved(jobId, save),
    onSuccess: ({ saved }, { jobId }) => {
      if (!userId) return;
      const key = candidateQueries.savedJobIds(getCandidateJobsService(), userId).queryKey;
      qc.setQueryData<string[]>(key, (ids = []) => (saved ? [...new Set([...ids, jobId])] : ids.filter((id) => id !== jobId)));
      void qc.invalidateQueries({ queryKey: key });
    },
    onError: () => void auth.refresh(),
  });
}
