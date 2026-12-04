/**
 * Classifies a query's status into the integration states the UI renders,
 * so web and city tell users the same thing. Works with any object shaped
 * like a TanStack Query result.
 */
import { isApiError, type ApiError } from './errors';
import type { ConnectivitySnapshot } from './connectivity';

export type ViewStateKind =
  | 'loading'
  | 'slow' // loading, and the server is taking long (cold start)
  | 'data'
  | 'empty'
  | 'unauthenticated'
  | 'forbidden'
  | 'plan-restricted'
  | 'not-found'
  | 'unavailable' // service down / timeout / gateway
  | 'network'
  | 'unexpected' // contract violation or unknown error
  | 'error'; // other non-retryable errors (validation, conflict, …)

export interface ViewState<T> {
  kind: ViewStateKind;
  data: T | undefined;
  error: ApiError | null;
  /** Showing data while a background refresh runs. */
  refreshing: boolean;
  /** Offer "Try again". */
  canRetry: boolean;
}

export interface QueryLike<T> {
  status: 'pending' | 'error' | 'success';
  data: T | undefined;
  error: unknown;
  isFetching: boolean;
}

export function classifyError(error: unknown): ViewStateKind {
  if (!isApiError(error)) return 'unexpected';
  switch (error.category) {
    case 'unauthenticated':
      return 'unauthenticated';
    case 'forbidden':
      return 'forbidden';
    case 'plan-restricted':
      return 'plan-restricted';
    case 'not-found':
      return 'not-found';
    case 'timeout':
    case 'unavailable':
    case 'rate-limited':
    case 'server':
      return 'unavailable';
    case 'network':
      return 'network';
    case 'unexpected-response':
    case 'invalid-request':
      return 'unexpected';
    default:
      return 'error';
  }
}

const RETRY_KINDS: ReadonlySet<ViewStateKind> = new Set(['unavailable', 'network', 'unexpected']);

export function viewState<T>(query: QueryLike<T>, opts: { isEmpty?: (data: T) => boolean; connectivity?: Pick<ConnectivitySnapshot, 'status'> } = {}): ViewState<T> {
  const error = isApiError(query.error) ? query.error : null;
  if (query.status === 'pending') {
    const s = opts.connectivity?.status;
    return { kind: s === 'slow' || s === 'waking' ? 'slow' : 'loading', data: undefined, error: null, refreshing: false, canRetry: false };
  }
  if (query.status === 'error') {
    const kind = classifyError(query.error);
    return { kind, data: query.data, error, refreshing: false, canRetry: RETRY_KINDS.has(kind) };
  }
  const data = query.data as T;
  const empty = opts.isEmpty ? opts.isEmpty(data) : Array.isArray(data) ? data.length === 0 : false;
  return { kind: empty ? 'empty' : 'data', data, error: null, refreshing: query.isFetching, canRetry: false };
}
