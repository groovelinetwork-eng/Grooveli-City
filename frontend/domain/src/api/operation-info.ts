/** One documented backend operation, derived from OpenAPI by scripts/generate-api.mjs. */
export interface OperationInfo {
  operationId: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** OpenAPI path template relative to /api/v1, e.g. `/orgs/{orgId}/hr/leave`. */
  path: string;
  tag: string;
  summary: string;
  /** public = no session; optional = works with or without one; session = cookie required. */
  auth: 'public' | 'optional' | 'session';
  /** `x-access` from the spec: public | user | member | platform | org-admin | optional | a permission. */
  access: string | null;
  permissions: string[];
  /** Subscription module that gates the operation (`403 MODULE_NOT_IN_PLAN`). */
  module: string | null;
  rateLimit: string | null;
  successStatus: number;
  /** envelope = { success, data, message }; bare = documented non-enveloped JSON; empty / binary. */
  response: 'envelope' | 'bare' | 'empty' | 'binary';
  request: 'json' | 'multipart' | null;
  paginated: boolean;
  orgScoped: boolean;
  idempotencyKey: boolean;
}
