'use client';

/**
 * Career development hooks (API mode). Queries are user-scoped and
 * epoch-guarded. Writes are sent once (never retried); a ref blocks a second
 * submission while one is in flight. After a confirmed write the affected
 * lists and the XP/level (`progress`) are refetched — nothing is awarded locally.
 */
import { useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { careerQueries, isApiError, queryKeys, type CareerService } from '@grooveli/frontend-domain/api';
import { useAuth } from '@/lib/auth/api-auth';
import { getCareerService } from './runtime';

const svc = () => getCareerService();
type Factory<T> = (s: CareerService, userId: string) => { queryKey: readonly unknown[]; queryFn: (c: { signal: AbortSignal }) => Promise<T>; staleTime: number };

function useCareerQuery<T>(factory: Factory<T>) {
  const auth = useAuth();
  const userId = auth.session?.user.id ?? '';
  const q = factory(svc(), userId);
  return useQuery({ ...q, queryKey: [...q.queryKey], queryFn: auth.epoch.guard(q.queryFn), enabled: !!userId });
}

export const useMissions = () => useCareerQuery(careerQueries.missions);
export const useCourses = () => useCareerQuery(careerQueries.courses);
export const useChallenges = () => useCareerQuery(careerQueries.challenges);
export const useAssessment = () => useCareerQuery(careerQueries.assessment);
export const useAchievements = () => useCareerQuery(careerQueries.achievements);

/** A once-only career write: blocks re-entry, never retries, then refetches what it changed. */
export function useCareerWrite<A, R>(fn: (args: A) => Promise<R>, affects: string[]) {
  const auth = useAuth();
  const qc = useQueryClient();
  const userId = auth.session?.user.id ?? '';
  const inFlight = useRef(false);
  const m = useMutation({
    retry: false,
    mutationFn: fn,
    onSettled: async (_r, e) => {
      inFlight.current = false;
      if (isApiError(e) && e.category === 'unauthenticated') return void auth.refresh();
      // Refetch after success, and after conflicts (e.g. already claimed) so the UI shows the server state.
      await Promise.all(['progress', 'achievements', ...affects].map((s) => qc.invalidateQueries({ queryKey: queryKeys.user('api', userId, s) })));
    },
  });
  return {
    ...m,
    /** Resolves with the server's answer, or undefined when blocked or failed (the error is on `error`). */
    run: async (args: A): Promise<R | undefined> => {
      if (inFlight.current) return undefined;
      inFlight.current = true;
      try {
        return await m.mutateAsync(args);
      } catch {
        return undefined;
      }
    },
  };
}
