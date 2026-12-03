/**
 * One frontend error model for every API failure: HTTP errors, transport
 * failures, timeouts, cancellation and contract violations. Messages are
 * safe to show to users; no headers, cookies or raw bodies are retained.
 */
import type { components } from './generated/openapi';

export type BackendErrorCode = components['schemas']['ErrorCode'];

export type ApiErrorCategory =
  | 'network' // fetch failed (offline, DNS, CORS, connection reset)
  | 'timeout' // no response within the configured timeout
  | 'aborted' // cancelled by the caller (navigation, query cancellation)
  | 'unauthenticated' // 401
  | 'forbidden' // 403 FORBIDDEN (role / permission / origin)
  | 'plan-restricted' // 403 MODULE_NOT_IN_PLAN
  | 'not-found' // 404
  | 'validation' // 400 VALIDATION_FAILED
  | 'conflict' // 409 CONFLICT
  | 'invalid-state' // NOT_ALLOWED_IN_STATE
  | 'payload-too-large' // 413
  | 'unsupported-media' // 415
  | 'rate-limited' // 429
  | 'unavailable' // 502/503/504, SERVICE_UNAVAILABLE
  | 'server' // 500 INTERNAL and other 5xx
  | 'unexpected-response' // 2xx/4xx body that does not match the documented contract
  | 'invalid-request'; // the frontend could not build the request (programming error)

export interface ApiErrorInit {
  category: ApiErrorCategory;
  message: string;
  /** `METHOD /template`, e.g. `GET /jobs/{jobId}`. */
  operation: string;
  status?: number | null;
  code?: BackendErrorCode | null;
  fields?: Record<string, string>;
  requestId?: string | null;
  retryAfterMs?: number | null;
  cause?: unknown;
}

const IDEMPOTENT = new Set(['GET', 'HEAD', 'OPTIONS']);
/** Retry-After values above this are not retried automatically. */
export const MAX_AUTO_RETRY_AFTER_MS = 10_000;

export class ApiError extends Error {
  override readonly name = 'ApiError';
  readonly category: ApiErrorCategory;
  readonly operation: string;
  readonly method: string;
  readonly status: number | null;
  readonly code: BackendErrorCode | null;
  readonly fields: Record<string, string> | undefined;
  readonly requestId: string | null;
  readonly retryAfterMs: number | null;

  constructor(init: ApiErrorInit) {
    super(init.message);
    this.category = init.category;
    this.operation = init.operation;
    this.method = init.operation.split(' ')[0] ?? '';
    this.status = init.status ?? null;
    this.code = init.code ?? null;
    this.fields = init.fields;
    this.requestId = init.requestId ?? null;
    this.retryAfterMs = init.retryAfterMs ?? null;
    if (init.cause !== undefined) Object.defineProperty(this, 'cause', { value: init.cause, enumerable: false });
  }

  /** Safe to repeat without side effects (HTTP-idempotent read). */
  get idempotent(): boolean {
    return IDEMPOTENT.has(this.method);
  }

  /**
   * A write that timed out or lost its connection: the server may still have
   * applied it. UIs must not offer a blind "try again"; they should refresh
   * state first. Never retried automatically.
   */
  get outcomeUnknown(): boolean {
    return !this.idempotent && (this.category === 'timeout' || this.category === 'network');
  }

  /** Transient failure that may succeed if the same request is sent again. */
  get retryable(): boolean {
    switch (this.category) {
      case 'network':
      case 'timeout':
      case 'unavailable':
        return true;
      case 'rate-limited':
        return this.retryAfterMs !== null && this.retryAfterMs <= MAX_AUTO_RETRY_AFTER_MS;
      default:
        return false;
    }
  }

  /** Serialisable summary for logs and diagnostics (no headers, cookies or bodies). */
  toJSON() {
    return {
      name: this.name,
      category: this.category,
      operation: this.operation,
      status: this.status,
      code: this.code,
      message: this.message,
      requestId: this.requestId,
      ...(this.fields ? { fields: this.fields } : {}),
    };
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError;
}

const SAFE_MESSAGES: Record<ApiErrorCategory, string> = {
  network: 'We could not reach Grooveli. Check your connection and try again.',
  timeout: 'The Grooveli server took too long to respond. It may be waking up; please try again.',
  aborted: 'The request was cancelled.',
  unauthenticated: 'Please sign in to continue.',
  forbidden: 'You do not have permission to do this.',
  'plan-restricted': "This feature is not included in your organisation's plan.",
  'not-found': 'We could not find what you were looking for.',
  validation: 'Some details need attention.',
  conflict: 'This changed since you loaded it. Refresh and try again.',
  'invalid-state': 'This action is not allowed right now.',
  'payload-too-large': 'That file or request is too large.',
  'unsupported-media': 'That file type is not supported.',
  'rate-limited': 'Too many requests. Please wait a moment and try again.',
  unavailable: 'This service is temporarily unavailable. Please try again shortly.',
  server: 'Something went wrong on our side. Please try again later.',
  'unexpected-response': 'We received an unexpected response from the server.',
  'invalid-request': 'This request could not be prepared.',
};

export function safeMessage(category: ApiErrorCategory): string {
  return SAFE_MESSAGES[category];
}

const BY_CODE: Partial<Record<BackendErrorCode, ApiErrorCategory>> = {
  VALIDATION_FAILED: 'validation',
  UNAUTHENTICATED: 'unauthenticated',
  FORBIDDEN: 'forbidden',
  MODULE_NOT_IN_PLAN: 'plan-restricted',
  NOT_FOUND: 'not-found',
  CONFLICT: 'conflict',
  NOT_ALLOWED_IN_STATE: 'invalid-state',
  PAYLOAD_TOO_LARGE: 'payload-too-large',
  UNSUPPORTED_MEDIA_TYPE: 'unsupported-media',
  RATE_LIMITED: 'rate-limited',
  INTERNAL: 'server',
  SERVICE_UNAVAILABLE: 'unavailable',
};

export function categoryForStatus(status: number, code: BackendErrorCode | null): ApiErrorCategory {
  if (code && BY_CODE[code]) return BY_CODE[code]!;
  if (status === 401) return 'unauthenticated';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not-found';
  if (status === 409) return 'conflict';
  if (status === 413) return 'payload-too-large';
  if (status === 415) return 'unsupported-media';
  if (status === 429) return 'rate-limited';
  if (status === 502 || status === 503 || status === 504) return 'unavailable';
  if (status >= 500) return 'server';
  if (status === 400 || status === 422) return 'validation';
  return 'unexpected-response';
}

const ERROR_CODES: ReadonlySet<string> = new Set<BackendErrorCode>([
  'VALIDATION_FAILED',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'MODULE_NOT_IN_PLAN',
  'NOT_FOUND',
  'CONFLICT',
  'NOT_ALLOWED_IN_STATE',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'RATE_LIMITED',
  'INTERNAL',
  'SERVICE_UNAVAILABLE',
]);

/** Reads the documented error envelope `{ success: false, message, error: { code, fields?, requestId? } }`. */
export function parseErrorBody(body: unknown): { message: string | null; code: BackendErrorCode | null; fields?: Record<string, string>; requestId: string | null } | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { success?: unknown; message?: unknown; error?: unknown };
  if (b.success !== false || !b.error || typeof b.error !== 'object') return null;
  const e = b.error as { code?: unknown; fields?: unknown; requestId?: unknown };
  const code = typeof e.code === 'string' && ERROR_CODES.has(e.code) ? (e.code as BackendErrorCode) : null;
  let fields: Record<string, string> | undefined;
  if (e.fields && typeof e.fields === 'object') {
    fields = {};
    for (const [k, v] of Object.entries(e.fields as Record<string, unknown>)) if (typeof v === 'string') fields[k] = v;
  }
  return {
    message: typeof b.message === 'string' && b.message.length <= 500 ? b.message : null,
    code,
    ...(fields ? { fields } : {}),
    requestId: typeof e.requestId === 'string' ? e.requestId : null,
  };
}

/** Parses `Retry-After` (seconds or HTTP date) into milliseconds. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  const s = Number(value);
  if (Number.isFinite(s) && s >= 0) return Math.round(s * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

export function contractViolation(operation: string, detail: string, requestId: string | null = null): ApiError {
  return new ApiError({ category: 'unexpected-response', message: safeMessage('unexpected-response'), operation, requestId, cause: new Error(detail) });
}
