'use client';

/**
 * AI assistant and notification hooks (API mode). User-scoped, epoch-guarded
 * queries; writes are sent once, blocked while in flight and never retried.
 * The unread count refreshes on window focus and when stale — no polling.
 */
import { useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { assistantQueries, isApiError, queryKeys, type NotificationSearch } from '@grooveli/frontend-domain/api';
import { useAuth } from '@/lib/auth/api-auth';
import { getAssistantService } from './runtime';

const svc = () => getAssistantService();
function useUser() {
  const auth = useAuth();
  return { auth, userId: auth.session?.user.id ?? '' };
}

export function useAssistantThread() {
  const { auth, userId } = useUser();
  const q = assistantQueries.thread(svc(), userId);
  return useQuery({ ...q, queryKey: [...q.queryKey], queryFn: auth.epoch.guard(q.queryFn), enabled: !!userId });
}

export function useNotifications(search: NotificationSearch = {}) {
  const { auth, userId } = useUser();
  const q = assistantQueries.notifications(svc(), userId, search);
  return useQuery({ ...q, queryKey: [...q.queryKey], queryFn: auth.epoch.guard(q.queryFn), enabled: !!userId });
}

export function useUnreadCount(enabled = true) {
  const { auth, userId } = useUser();
  const q = assistantQueries.unreadCount(svc(), userId);
  return useQuery({ ...q, queryKey: [...q.queryKey], queryFn: auth.epoch.guard(q.queryFn), enabled: !!userId && enabled, refetchOnWindowFocus: true });
}

/** One write at a time, never retried; refetches the given scopes afterwards (success or failure). */
function useOnceWrite<A, R>(fn: (a: A) => Promise<R>, scopes: string[]) {
  const { auth, userId } = useUser();
  const qc = useQueryClient();
  const inFlight = useRef(false);
  const m = useMutation({
    retry: false,
    mutationFn: fn,
    onSettled: async (_r, e) => {
      inFlight.current = false;
      if (isApiError(e) && e.category === 'unauthenticated') return void auth.refresh();
      await Promise.all(scopes.map((s) => qc.invalidateQueries({ queryKey: queryKeys.user('api', userId, s) })));
    },
  });
  return {
    ...m,
    run: async (a: A): Promise<R | undefined> => {
      if (inFlight.current) return undefined;
      inFlight.current = true;
      try {
        return await m.mutateAsync(a);
      } catch {
        return undefined;
      }
    },
  };
}

/** Sends a message; the stored thread (both turns) is re-read afterwards, also after a failure. */
export const useSendAssistantMessage = () => useOnceWrite((text: string) => svc().send(text), ['assistant-thread']);
export const useClearAssistantThread = () => useOnceWrite(() => svc().clearThread(), ['assistant-thread']);
export const useMarkNotificationsRead = () => useOnceWrite((ids: string[] | 'all') => svc().markRead(ids), ['notifications']);

export function useConfirmAssistantApplications() {
  const key = useRef<string | null>(null);
  const w = useOnceWrite(
    (jobIds: string[]) => svc().confirmApplications(jobIds, { idempotencyKey: (key.current ??= globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`) }),
    ['applications', 'job-matches', 'progress', 'assistant-thread', 'notifications'],
  );
  return {
    ...w,
    /** A new key per confirmation dialog; kept for a manual retry of the same confirmation. */
    resetKey: () => (key.current = null),
  };
}
