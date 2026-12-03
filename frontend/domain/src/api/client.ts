/**
 * Canonical REST client for the Grooveli API (both frontend apps).
 *
 * - Documented REST routes only: callers pass an OpenAPI path template and
 *   method, so params, bodies and results are type-checked.
 * - Envelope handling follows the documented contract per operation: most
 *   2xx bodies are `{ success, data, message }` and resolve to `data`; the
 *   operations listed in BARE_RESPONSE_OPERATIONS resolve to the body as-is.
 *   Bodies that do not match their contract raise `unexpected-response`.
 * - Timeouts follow the coordinated policy in timeouts.ts: profiles for warm
 *   reads, cold starts, authentication and transfers. The deadline also
 *   covers reading the response body. Caller cancellation is honoured
 *   throughout and reported separately from timeouts.
 * - The client never retries. TanStack Query owns retry policy (reads only);
 *   writes are never repeated. `ensureReady()` performs one bounded, on-demand
 *   readiness check (GET /health) before cold-start-sensitive writes such as
 *   login. There is no background keep-alive.
 * - Cookies: requests carry the browser's httpOnly session cookie (same-origin
 *   via the proxy, or `include` for an explicitly configured absolute URL).
 *   The client never reads, stores or logs credentials.
 */
import { BARE_RESPONSE_OPERATIONS, EMPTY_RESPONSE_OPERATIONS } from './generated/bare-responses';
import { ApiError, categoryForStatus, contractViolation, parseErrorBody, parseRetryAfter, safeMessage, type ApiErrorCategory, type ApiErrorInit } from './errors';
import { createConnectivityMonitor, type ConnectivityMonitor } from './connectivity';
import { DEFAULT_TIMEOUTS, READINESS_MAX_WAIT_MS, type TimeoutProfile, type TimeoutProfiles } from './timeouts';
import type { ApiPaths, CallOptions, HttpMethod, Operation, PathsWithMethod, RequestOptions, ResponseData } from './types';

/** Warm-read timeout (kept for configuration compatibility). */
export const DEFAULT_TIMEOUT_MS = DEFAULT_TIMEOUTS.read;
export const DEFAULT_SLOW_THRESHOLD_MS = 4_000;
const REQUEST_ID = /^[\w.-]{1,64}$/;
/** Gateway statuses: the backend itself did not answer (cold start, crash, proxy timeout). */
const GATEWAY_STATUSES = new Set([502, 503, 504]);
/** Health checks per ensureReady() call: enough to span one cold start, never a polling loop. */
const READINESS_ATTEMPTS = 2;

export interface ApiClientConfig {
  /** `/api/v1` (same-origin proxy, recommended) or an absolute `https://host/api/v1`. */
  baseUrl: string;
  fetch?: typeof fetch;
  /** Per-profile timeouts; unspecified profiles use DEFAULT_TIMEOUTS. */
  timeouts?: Partial<TimeoutProfiles>;
  /** @deprecated use `timeouts.read` */
  timeoutMs?: number;
  slowThresholdMs?: number;
  /** Shared monitor for UI state; an internal one is created when omitted (warmth is always tracked). */
  monitor?: ConnectivityMonitor;
  /** Prefix for generated X-Request-Id values, e.g. `web` / `city`. */
  clientName?: string;
}

type Method<M extends HttpMethod> = <P extends PathsWithMethod<M>>(
  path: P,
  ...args: RequestOptionsArgs<Operation<P, M>>
) => Promise<ResponseData<Operation<P, M>>>;

/** Options are optional when the operation has no required path params or body. */
type RequestOptionsArgs<O> = {} extends RequestOptions<O> ? [options?: RequestOptions<O>] : [options: RequestOptions<O>];

export interface ReadyOptions {
  signal?: AbortSignal;
  /** Total budget across attempts (default READINESS_MAX_WAIT_MS). */
  maxWaitMs?: number;
}

export interface ApiClient {
  readonly baseUrl: string;
  readonly timeouts: Readonly<TimeoutProfiles>;
  get: Method<'get'>;
  post: Method<'post'>;
  put: Method<'put'>;
  patch: Method<'patch'>;
  delete: Method<'delete'>;
  /** True when the backend answered within the warm window. */
  isWarm(): boolean;
  /**
   * Resolves once the backend answers GET /health (immediately when warm).
   * Bounded (two cold-start attempts at most), single-flight, never polls in
   * the background. Rejects with the last ApiError when the backend stays
   * unavailable, or `aborted` when cancelled. Call before login and other
   * writes that must not hit a cold start.
   */
  ensureReady(opts?: ReadyOptions): Promise<void>;
}

interface RawRequest extends CallOptions {
  params?: { path?: Record<string, unknown>; query?: Record<string, unknown> };
  body?: unknown;
}

export function normaliseBaseUrl(raw: string): string {
  const v = raw.trim().replace(/\/+$/, '');
  if (!v) throw new Error('API base URL is empty.');
  if (v.startsWith('/')) {
    if (v.startsWith('//')) throw new Error(`API base URL "${raw}" must be a same-origin path or an absolute http(s) URL.`);
    return v;
  }
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new Error(`API base URL "${raw}" is not a valid URL.`);
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error(`API base URL "${raw}" must use http(s).`);
  if (u.username || u.password) throw new Error('API base URL must not contain credentials.');
  return v;
}

export function buildPath(template: string, path: Record<string, unknown> | undefined, operation: string): string {
  return template.replace(/\{([^}]+)\}/g, (_m, name: string) => {
    const value = path?.[name];
    if (value === undefined || value === null || value === '') {
      throw new ApiError({ category: 'invalid-request', message: safeMessage('invalid-request'), operation, cause: new Error(`Missing path parameter "${name}"`) });
    }
    if (typeof value !== 'string' && typeof value !== 'number') {
      throw new ApiError({ category: 'invalid-request', message: safeMessage('invalid-request'), operation, cause: new Error(`Path parameter "${name}" must be a string or number`) });
    }
    return encodeURIComponent(String(value));
  });
}

/** Encodes query params: skips undefined/null, repeats keys for arrays, ISO for dates. */
export function buildQuery(query: Record<string, unknown> | undefined, operation: string): string {
  if (!query) return '';
  const sp = new URLSearchParams();
  const add = (k: string, v: unknown) => {
    if (v === undefined || v === null) return;
    if (v instanceof Date) sp.append(k, v.toISOString());
    else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') sp.append(k, String(v));
    else throw new ApiError({ category: 'invalid-request', message: safeMessage('invalid-request'), operation, cause: new Error(`Query parameter "${k}" has an unsupported type`) });
  };
  for (const [k, v] of Object.entries(query)) {
    if (Array.isArray(v)) v.forEach((item) => add(k, item));
    else add(k, v);
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

function makeRequestId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return `${prefix}_${rand}`.slice(0, 64);
}

function isFormData(v: unknown): v is FormData {
  return typeof FormData !== 'undefined' && v instanceof FormData;
}

/** Rejects as soon as the signal aborts, so a stalled body read cannot outlive the deadline. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal, onAbort: () => void): Promise<T> {
  if (signal.aborted) {
    onAbort();
    return Promise.reject(signal.reason ?? new Error('aborted'));
  }
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      onAbort();
      reject(signal.reason ?? new Error('aborted'));
    };
    signal.addEventListener('abort', abort, { once: true });
    work.then(
      (v) => {
        signal.removeEventListener('abort', abort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener('abort', abort);
        reject(e);
      },
    );
  });
}

export function createApiClient(config: ApiClientConfig): ApiClient {
  const baseUrl = normaliseBaseUrl(config.baseUrl);
  const doFetch = config.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const timeouts: TimeoutProfiles = { ...DEFAULT_TIMEOUTS, ...(config.timeoutMs ? { read: config.timeoutMs } : {}), ...config.timeouts };
  const slowAfter = config.slowThresholdMs ?? DEFAULT_SLOW_THRESHOLD_MS;
  const monitor = config.monitor ?? createConnectivityMonitor();
  const prefix = (config.clientName ?? 'fe').replace(/[^\w.-]/g, '').slice(0, 12) || 'fe';
  const credentials: RequestCredentials = baseUrl.startsWith('/') ? 'same-origin' : 'include';

  /** Explicit ms > explicit profile > coldStart while the backend may be asleep > the method's default. */
  function resolveTimeout(opts: RawRequest): number {
    if (opts.timeoutMs) return opts.timeoutMs;
    const profile: TimeoutProfile = opts.timeoutProfile ?? (monitor.isWarm() ? 'read' : 'coldStart');
    // A cold backend always gets the cold-start budget, even for an explicit warm profile.
    return monitor.isWarm() ? timeouts[profile] : Math.max(timeouts[profile], timeouts.coldStart);
  }

  async function request(method: Uppercase<HttpMethod>, template: string, opts: RawRequest = {}): Promise<unknown> {
    const operation = `${method} ${template}`;
    const url = `${baseUrl}${buildPath(template, opts.params?.path, operation)}${buildQuery(opts.params?.query, operation)}`;
    const responseType = opts.responseType ?? 'json';
    const idempotent = method === 'GET';

    const headers = new Headers();
    headers.set('Accept', responseType === 'json' ? 'application/json' : '*/*');
    for (const [k, v] of Object.entries(opts.headers ?? {})) {
      if (/^(cookie|authorization|host|origin)$/i.test(k)) continue; // never set by callers
      headers.set(k, v);
    }
    const requestId = headers.get('X-Request-Id') && REQUEST_ID.test(headers.get('X-Request-Id')!) ? headers.get('X-Request-Id')! : makeRequestId(prefix);
    headers.set('X-Request-Id', requestId);
    if (opts.idempotencyKey) headers.set('Idempotency-Key', opts.idempotencyKey);

    let body: BodyInit | undefined;
    if (opts.body !== undefined) {
      if (method === 'GET') throw new ApiError({ category: 'invalid-request', message: safeMessage('invalid-request'), operation, cause: new Error('GET requests cannot have a body') });
      if (isFormData(opts.body)) body = opts.body; // the browser sets the multipart boundary
      else {
        headers.set('Content-Type', 'application/json');
        body = JSON.stringify(opts.body);
      }
    }

    // Cancellation: caller signal + deadline, distinguishable afterwards. The
    // deadline covers headers and body.
    const controller = new AbortController();
    let timedOut = false;
    const external = opts.signal;
    const onExternalAbort = () => controller.abort(external?.reason);
    if (external?.aborted) controller.abort(external.reason);
    else external?.addEventListener('abort', onExternalAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, resolveTimeout(opts));
    const tracker = monitor.begin();
    const slowTimer = setTimeout(() => tracker.markSlow(), slowAfter);
    let outcome: 'success' | ApiErrorCategory = 'success';
    let responded = false;

    const fail = (category: ApiErrorCategory, extra: Partial<ApiErrorInit> = {}) => {
      outcome = category;
      // A write that timed out or lost its connection may still have been applied.
      const unknownOutcome = !idempotent && (category === 'timeout' || category === 'network');
      return new ApiError({
        category,
        message: unknownOutcome ? 'The server did not confirm this action. It may still have completed, so check before trying again.' : safeMessage(category),
        operation,
        requestId,
        ...extra,
      });
    };
    const transportFailure = (cause: unknown) => (timedOut ? fail('timeout', { cause }) : controller.signal.aborted ? fail('aborted', { cause }) : fail('network', { cause }));

    let res: Response | undefined;
    const read = <T>(work: Promise<T>) => untilAborted(work, controller.signal, () => void res?.body?.cancel().catch(() => undefined));

    try {
      if (controller.signal.aborted) throw fail('aborted');
      try {
        res = await doFetch(url, { method, headers, body, credentials, signal: controller.signal, redirect: 'error' });
      } catch (cause) {
        throw transportFailure(cause);
      }
      responded = !GATEWAY_STATUSES.has(res.status);
      const serverRequestId = res.headers.get('X-Request-Id') ?? requestId;

      if (!res.ok) {
        let parsed: ReturnType<typeof parseErrorBody> = null;
        try {
          parsed = parseErrorBody(await read(res.json()));
        } catch {
          if (controller.signal.aborted) throw transportFailure(undefined);
          /* non-JSON error body (e.g. gateway page) */
        }
        const category = categoryForStatus(res.status, parsed?.code ?? null);
        // Backend 4xx messages are written for users; 5xx and unknown bodies get a safe generic message.
        const message = res.status < 500 && parsed?.message ? parsed.message : safeMessage(category);
        outcome = category;
        throw new ApiError({
          category,
          message,
          operation,
          status: res.status,
          code: parsed?.code ?? null,
          fields: parsed?.fields,
          requestId: parsed?.requestId ?? serverRequestId,
          retryAfterMs: parseRetryAfter(res.headers.get('Retry-After')),
        });
      }

      if (responseType === 'blob') return await read(res.blob());
      if (responseType === 'text') return await read(res.text());

      const key = `${method} ${template}`;
      if (res.status === 204 || res.headers.get('Content-Length') === '0') {
        if (EMPTY_RESPONSE_OPERATIONS.has(key)) return undefined;
        throw fail('unexpected-response', { status: res.status, requestId: serverRequestId, cause: new Error('Empty body where the contract documents JSON') });
      }
      const type = res.headers.get('Content-Type') ?? '';
      if (!/\bjson\b/i.test(type)) {
        throw fail('unexpected-response', { status: res.status, requestId: serverRequestId, cause: new Error(`Expected JSON, got "${type.slice(0, 60)}"`) });
      }
      let json: unknown;
      try {
        json = await read(res.json());
      } catch (cause) {
        if (controller.signal.aborted) throw transportFailure(cause);
        throw fail('unexpected-response', { status: res.status, requestId: serverRequestId, cause });
      }
      if (BARE_RESPONSE_OPERATIONS.has(key)) return json;
      if (json && typeof json === 'object' && (json as { success?: unknown }).success === true && 'data' in (json as object)) {
        return (json as { data: unknown }).data;
      }
      outcome = 'unexpected-response';
      throw contractViolation(operation, 'Response is not the documented { success: true, data } envelope', serverRequestId);
    } catch (e) {
      if (e instanceof ApiError) {
        outcome = e.category;
        throw e;
      }
      // Body read failures after headers arrived.
      throw transportFailure(e);
    } finally {
      clearTimeout(timer);
      clearTimeout(slowTimer);
      external?.removeEventListener('abort', onExternalAbort);
      tracker.end(outcome, responded);
    }
  }

  let readiness: Promise<void> | null = null;

  /** At most READINESS_ATTEMPTS health checks within maxWaitMs, one second apart. */
  async function waitUntilReady(opts: ReadyOptions): Promise<void> {
    const deadline = Date.now() + (opts.maxWaitMs ?? READINESS_MAX_WAIT_MS);
    let last: unknown = null;
    for (let attempt = 0; attempt < READINESS_ATTEMPTS; attempt += 1) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      try {
        await request('GET', '/health', { timeoutMs: Math.min(timeouts.coldStart, remaining) });
        return;
      } catch (e) {
        last = e;
        if (!(e instanceof ApiError) || !e.retryable) throw e; // aborted, contract errors, 4xx: stop
      }
      if (attempt < READINESS_ATTEMPTS - 1) await new Promise((r) => setTimeout(r, Math.min(1000, Math.max(0, deadline - Date.now()))));
    }
    throw last ?? new ApiError({ category: 'timeout', message: safeMessage('timeout'), operation: 'GET /health' });
  }

  const method =
    <M extends HttpMethod>(m: M): Method<M> =>
    ((path: string, options?: RawRequest) => request(m.toUpperCase() as Uppercase<HttpMethod>, path, options)) as unknown as Method<M>;

  return {
    baseUrl,
    timeouts,
    get: method('get'),
    post: method('post'),
    put: method('put'),
    patch: method('patch'),
    delete: method('delete'),
    isWarm: () => monitor.isWarm(),
    ensureReady(opts = {}) {
      if (monitor.isWarm()) return Promise.resolve();
      // Single-flight: concurrent callers share one readiness check. A caller's
      // own signal only cancels its wait, not the shared check.
      readiness ??= waitUntilReady({ maxWaitMs: opts.maxWaitMs }).finally(() => {
        readiness = null;
      });
      if (!opts.signal) return readiness;
      return untilAborted(readiness, opts.signal, () => undefined).catch((e) => {
        if (opts.signal?.aborted) throw new ApiError({ category: 'aborted', message: safeMessage('aborted'), operation: 'GET /health' });
        throw e;
      });
    },
  };
}

export type { ApiPaths };
