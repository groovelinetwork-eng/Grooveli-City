/**
 * Type helpers over the generated OpenAPI `paths`. They let the client accept
 * a documented path template + method and infer path params, query params,
 * request body and the response payload, so endpoint usage is checked at
 * compile time without hand-written contracts.
 */
import type { components, paths } from './generated/openapi';

export type ApiPaths = paths;
export type ApiSchemas = components['schemas'];
export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** Documented path templates that support method M. */
export type PathsWithMethod<M extends HttpMethod> = {
  [P in keyof paths]: paths[P] extends Record<M, object> ? P : never;
}[keyof paths];

export type Operation<P extends keyof paths, M extends HttpMethod> = paths[P] extends Record<M, infer O> ? O : never;

type Parameters_<O> = O extends { parameters: infer X } ? X : never;
type Defined<T> = Exclude<T, undefined>;

export type PathParams<O> = Parameters_<O> extends { path?: infer X } ? Defined<X> : never;
export type QueryParams<O> = Parameters_<O> extends { query?: infer X } ? Defined<X> : never;

type RequestContent<O> = O extends { requestBody?: infer B } ? (Defined<B> extends { content: infer C } ? C : never) : never;
export type JsonBody<O> = RequestContent<O> extends { 'application/json': infer J } ? J : never;
export type IsMultipart<O> = RequestContent<O> extends { 'multipart/form-data': unknown } ? true : false;
export type RequestBody<O> = IsMultipart<O> extends true ? FormData : JsonBody<O>;
type BodyRequired<O> = O extends { requestBody: object } ? true : false;

type SuccessStatus = 200 | 201 | 202 | 204;
/** Raw 2xx JSON body as documented (envelope included). */
export type ResponseBody<O> = O extends { responses: infer R }
  ? {
      [S in keyof R & SuccessStatus]: R[S] extends { content: { 'application/json': infer J } } ? J : undefined;
    }[keyof R & SuccessStatus]
  : never;

/**
 * What the client resolves to: `data` for enveloped responses, the documented
 * body for bare ones (e.g. /games). Mirrors the runtime rule in client.ts.
 */
export type ResponseData<O> = ResponseBody<O> extends { success: true; data: infer D } ? D : ResponseBody<O>;

export type ResponseFor<P extends keyof paths, M extends HttpMethod> = ResponseData<Operation<P, M>>;

type PathPart<O> = [PathParams<O>] extends [never] ? { path?: undefined } : { path: PathParams<O> };
type QueryPart<O> = [QueryParams<O>] extends [never] ? { query?: undefined } : { query?: QueryParams<O> };

export type ParamsFor<O> = PathPart<O> & QueryPart<O>;

type ParamsArg<O> = [PathParams<O>] extends [never] ? { params?: ParamsFor<O> } : { params: ParamsFor<O> };
type BodyArg<O> = [RequestBody<O>] extends [never]
  ? { body?: undefined }
  : BodyRequired<O> extends true
    ? { body: RequestBody<O> }
    : { body?: RequestBody<O> };

export interface CallOptions {
  /** Cancels the request (TanStack Query passes one to every query function). */
  signal?: AbortSignal;
  /** Timeout profile (timeouts.ts). Default: 'read' when the backend is warm, 'coldStart' otherwise. */
  timeoutProfile?: 'read' | 'coldStart' | 'auth' | 'transfer';
  /** Explicit timeout in ms; overrides the profile (use sparingly). */
  timeoutMs?: number;
  /** Client-generated key for operations that document `Idempotency-Key`. */
  idempotencyKey?: string;
  /** Extra request headers. Cookies and auth headers are never set here. */
  headers?: Record<string, string>;
  /** `blob` / `text` for file or non-JSON responses. */
  responseType?: 'json' | 'blob' | 'text';
}

export type RequestOptions<O> = ParamsArg<O> & BodyArg<O> & CallOptions;

/** Paginated collection as documented by `{ items, page, pageSize, total }`. */
export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  /** Derived: whether another page exists. */
  hasNextPage: boolean;
}
