/**
 * In-memory bus for API errors observed by the query/mutation caches. The
 * auth provider listens for `unauthenticated` errors from private requests
 * and re-validates the session (it never signs the user out on its own).
 */
import type { QueryKey } from '@tanstack/react-query';

type Listener = (error: unknown, queryKey: QueryKey | null) => void;
const listeners = new Set<Listener>();

export const apiErrorBus = {
  emit(error: unknown, queryKey: QueryKey | null) {
    for (const l of listeners) l(error, queryKey);
  },
  subscribe(l: Listener) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
};
