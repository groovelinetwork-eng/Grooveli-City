# Frontend integration architecture

This document covers how `frontend/web` and `frontend/city` talk to the Grooveli API (`backend/api`, NestJS, `/api/v1`). It was established in Step 1 of the integration roadmap.

- **Development how-tos:** [DEVELOPMENT_GUIDE.md](DEVELOPMENT_GUIDE.md).
- **Feature-to-endpoint map:** [FEATURE_INVENTORY.md](FEATURE_INVENTORY.md).

## 1. Layers

```
UI components (web pages, city panels)
  → feature hooks              web: src/lib/api/hooks.ts · city: src/app/query.tsx
  → query layer                TanStack Query + shared factories (domain api/queries.ts, api/query.ts)
  → domain services/adapters   domain api/services.ts (API + mock implementations), api/adapters.ts
  → transport                  domain api/client.ts → same-origin /api/v1 proxy → backend
```

Rules:
- UI components never call `fetch`. A city test enforces this for city source.
- Server state lives in TanStack Query.
- Zustand keeps client state only:
  - the web demo store in mock mode;
  - UI and city state: camera, settings, selection.

## 2. Package boundaries

| Location | Contents | Imported by |
|---|---|---|
| `@grooveli/frontend-domain/api` (`frontend/domain/src/api/`) | Browser-safe foundation: client, errors, connectivity monitor, generated types, adapters, services, query conventions, session model, view states | web, city |
| `@grooveli/frontend-domain/api/proxy` | Same-origin proxy handler and the full operation catalogue. **Server and dev-server only** (keeps private route names out of the city bundle). | web route handler, city Vite plugin |
| `frontend/domain/src/api/generated/` | Generated from `backend/api/openapi/openapi.json`; never edited by hand | the two entries above |
| `frontend/web` | Next.js route handler `src/app/api/v1/[...path]/route.ts`; `QueryProvider`; feature hooks; integration states; route integration registry | — |
| `frontend/city` | `CityQueryProvider`, city hooks, `vite.api-proxy.ts` | — |

`packages/shared` and `backend/api` are unchanged. The foundation extends the existing frontend-owned domain package rather than adding a new package.

## 3. API client (`api/client.ts`)

**Calls:**
- `client.get/post/put/patch/delete(pathTemplate, { params: { path, query }, body, signal, timeoutMs, idempotencyKey, headers, responseType })`.
- Path, query, body and result types are inferred from the generated `paths`. Undocumented paths or methods fail to compile (`tests/api-types.check.ts`).
- Path params are URI-encoded.
- Query params are encoded as follows: `undefined`/`null` are skipped, arrays repeat the key, dates become ISO strings.

**Requests:**
- JSON bodies are serialised, and `FormData` passes through for multipart uploads.
- `responseType: 'blob' | 'text'` handles file responses.
- An `X-Request-Id` (`web_…` / `city_…`) is sent on every request, and the server's ID is kept on errors.
- Credentials are `same-origin` for the default relative base and `include` for an explicitly configured absolute base. Callers can't set `Cookie`, `Authorization`, `Host` or `Origin`.

**Timeouts and cancellation:** profiles from `api/timeouts.ts`; see §10 for how they fit together.
- **Profiles:** `read` 20 s (warm backend), `coldStart` 60 s, `auth` 30 s, `transfer` 60 s.
- **Automatic choice:** a request uses `coldStart` whenever no real backend response has been seen in the last 10 minutes. An explicit profile never shortens a cold start. Callers can pass `timeoutProfile`, or `timeoutMs` to override.
- **Body reading:** the deadline also covers reading the response body; a stalled body stream is cancelled.
- **Cancellation:** caller `AbortSignal` support; TanStack passes one to every query. `timeout` and `aborted` are distinguished.
- **Writes:** a write that times out or loses its connection is `outcomeUnknown`, with a message saying it may have completed. It is never retried.
- **`client.ensureReady()`:** one on-demand readiness check (`GET /health`) before cold-start-sensitive writes such as login.
  - Single-flight across callers, at most 2 attempts.
  - Immediate when the backend is warm.
  - No background polling.

**Responses:** handled per documented contract, not by guessing.
- Operations whose 2xx body is `{ success: true, data, message }` resolve to `data`.
- The 7 operations in `generated/bare-responses.ts` (all under `/games`) resolve to the body.
- Anything else raises `unexpected-response`: a missing envelope, non-JSON, malformed JSON, or an empty body where JSON is documented. A `data` property alone is never unwrapped blindly.

**Retries:** the client never retries; the query layer decides (§6).

## 4. Error model (`api/errors.ts`)

`ApiError` fields:
- `category`;
- `status`, `code` (the backend `ErrorCode`);
- `message`, which is safe for users: the backend's 4xx message, or a generic message for 5xx and transport failures;
- `fields` (validation), `requestId`, `retryAfterMs`, `operation` (`GET /jobs/{jobId}`), `idempotent`, `retryable`.

It holds no headers, cookies or bodies, and `toJSON()` is log-safe.

| Category | Source | Retryable (reads only) |
|---|---|---|
| `network` | fetch rejected | yes |
| `timeout` | no response in time | yes |
| `aborted` | caller cancelled | no |
| `unauthenticated` | 401 | no |
| `forbidden` | 403 `FORBIDDEN` | no |
| `plan-restricted` | 403 `MODULE_NOT_IN_PLAN` | no |
| `not-found` | 404 | no |
| `validation` | 400 `VALIDATION_FAILED` | no |
| `conflict` | 409 `CONFLICT` | no |
| `invalid-state` | `NOT_ALLOWED_IN_STATE` | no |
| `payload-too-large` | 413 | no |
| `unsupported-media` | 415 | no |
| `rate-limited` | 429 | only when `Retry-After` ≤ 10 s |
| `unavailable` | 502/503/504, `SERVICE_UNAVAILABLE` | yes |
| `server` | 500 `INTERNAL` | no |
| `unexpected-response` | contract violation | no |
| `invalid-request` | the frontend couldn't build the request | no |

`viewState()` (`api/view-state.ts`) maps a query to one of these UI states: `loading`, `slow`, `data`, `empty`, `unauthenticated`, `forbidden`, `plan-restricted`, `not-found`, `unavailable`, `network`, `unexpected` or `error`. A failure is never shown as `empty`.

## 5. Generated contract

`pnpm --filter @grooveli/frontend-domain api:generate` reads `backend/api/openapi/openapi.json`, which is backend-owned and read-only for us. It writes:
- `generated/openapi.ts`: `openapi-typescript` 7.13.0, types only;
- `generated/operations.ts`: catalogue of all 205 operations with method, path, auth, `x-access`, `x-permissions`, `x-module`, rate limit, response kind, request kind, pagination, org scope and idempotency key. Server-only;
- `generated/bare-responses.ts`: the non-enveloped and empty-response sets. Browser-safe.

`api:check` fails if the generated files are stale; run it in CI before builds. Transport types (`ApiSchemas['Job']`) stay separate from domain models (`Job` in `domain/src/types.ts`), and adapters connect the two.

## 6. Query layer (`api/query.ts`, `api/queries.ts`)

**Keys:** `['grooveli', mode, scope, …]`.

| Scope | Key |
|---|---|
| public | `['grooveli', mode, 'public', resource, params?]` |
| session | `['grooveli', mode, 'session']` |
| user | `['grooveli', mode, 'user', userId, resource, params?]` |
| org | `['grooveli', mode, 'org', userId, organizationId, resource, params?]` |

Params are normalised: empty values are dropped and arrays sorted, so equivalent requests share an entry. The mode segment keeps mock and API caches apart. `userId` and `organizationId` keep people and workspaces apart.

**Defaults** (`createQueryClientConfig`):
- Stale time: public 60 s, private 30 s, session 5 min. `gcTime` is 5 min.
- `refetchOnWindowFocus` is off.
- Queries retry only idempotent requests that are `retryable`, at most twice. Backoff is 1 s, 2 s, 4 s … capped at 8 s, or follows `Retry-After`.
- Mutations never retry automatically, because a timed-out write may have succeeded.

**Cleanup helpers:**
- `clearSessionScopedQueries`: logout or a different user. Removes session, user and org data and the mutation cache.
- `clearOrganizationQueries`: organisation switch. Removes other organisations' data.
- `clearModeQueries`: mode change.
- `reconcileSessionCache(prev, next)`: applies whichever cleanup a session change needs. Step 2 calls it whenever the session query resolves.

**Providers:** one `QueryClient` per mounted app, created with `useState`. There's no module-level client, so a Next.js server render can never share cache between requests.

## 7. Data modes

| | Web | City |
|---|---|---|
| Variable | `NEXT_PUBLIC_DATA_MODE` | `VITE_DATA_MODE` |
| Values | `mock` (default for local development) or `api`; anything else throws | same |
| Production guard | `next.config.mjs` refuses to build when `VERCEL_ENV=production` or `GROOVELI_DEPLOY_ENV=production` and the mode is unset; API mode through the proxy also requires `API_PROXY_TARGET` | `vite.config.ts`, same rule |

- **Mock mode:**
  - the web demo store and legacy `getService()` mock adapters work exactly as before;
  - the new services serve deterministic public fixtures.
- **API mode:**
  - integrated features call the backend;
  - routes whose feature isn't integrated yet render **Integration pending**, using `IntegrationRouteGate` and `lib/integration/registry.ts`, instead of mock records;
  - legacy `getService()` mutations reject with `ApiNotAvailableError` without sending a request;
  - the city bridge (a localStorage projection of the demo store) is not written;
  - no mock fallback exists anywhere, and a failed request shows its error state.
- **Caches:** the mode is part of every query key.

## 8. Routing and environment

**Browser:** both apps call same-origin `/api/v1`.
- Web, development and production: the Next.js route handler `src/app/api/v1/[...path]/route.ts` serves it.
- City under the web app, at `:3000/city` and in production at `/city`: the same Next.js handler, since it is the same origin.
- City standalone at `:3001`: the Vite dev and preview plugin `vite.api-proxy.ts` serves it, sharing the same handler code.

**Upstream:** `API_PROXY_TARGET`, server-only, for example `https://grooveli-city.onrender.com` or `http://localhost:4000`.
- It must be https, except for localhost, and carry no credentials.
- When unset, the proxy answers `503 SERVICE_UNAVAILABLE`. It never guesses a target.

**Proxy policy** (`api/proxy.ts`, fail closed):
- Only documented operations (method + path template) are forwarded; anything else gets 404. Path segments are decoded, validated and re-encoded, so traversal and encoded slashes are rejected.
- **CSRF:** unsafe methods need an `Origin` equal to the frontend origin, and `Sec-Fetch-Site` must not be `cross-site`. The request is then forwarded server-to-server without `Origin`; see the backend requirement below.
- **Request headers:** an allow-list:
  - `accept`, `accept-language`, `content-type`, `if-none-match`, `if-modified-since`;
  - `idempotency-key`, `user-agent`, a valid `x-request-id`;
  - `Cookie`, reduced to `grooveli_session`.

  Everything else is dropped. That includes `Authorization`, `Host`, `Origin`, `Referer` and all client-supplied forwarding and IP headers (`X-Forwarded-*`, `Forwarded`, `X-Real-IP`, `CF-Connecting-IP`, `True-Client-IP`), so a client cannot spoof its identity to the backend's IP-based rate limits.
- **Upstream:** fixed by configuration; the request's `Host` and forwarding headers cannot change it.
- **Paths:** the method and the query string are forwarded unchanged. The path must match a documented operation, and path plus query must be ≤ 8 KB (otherwise 414).
- **Response headers:** an allow-list. `Set-Cookie` values are limited to `grooveli_session`, with `Domain` removed so the cookie binds to the frontend origin.
  - Multiple `Set-Cookie` values pass through in order, including the logout cookie (`Expires` in 1970).
  - `HttpOnly`, `Secure`, `SameSite=Lax`, `Path`, `Expires` and `Max-Age` are preserved.
- **Upstream errors:** statuses and bodies pass through unchanged. This includes non-JSON gateway pages, which the client classifies as `unavailable`.
- **Proxy-generated errors** are documented envelopes with `error.source: "proxy"`:
  - 400 invalid path; 403 origin; 404 undocumented operation; 413 body too large; 414 URL too long;
  - 502 unreachable or redirect; 503 not configured; 504 upstream timeout.
- **Caching:** non-public operations, and any response that sets a cookie, are forced to `Cache-Control: private, no-store`.
- **Redirects:** never followed. Upstream 3xx becomes 502.
- **Timeouts:** upstream 55 s (`API_PROXY_TIMEOUT_MS`, capped at 55 s), inside the route's 60 s `maxDuration` (§10).
- **Logging:** none. Errors never include cookies, the upstream URL or request bodies.

**Backend cross-site protection** (`backend/api/src/bootstrap.ts`) and how the proxy satisfies it:

| Backend rule | Proxied request |
|---|---|
| `GET`/`HEAD`/`OPTIONS` always allowed | Forwarded as is |
| Unsafe method **without** `Origin` → allowed ("not from a cross-site browser context") | The proxy strips `Origin` after enforcing its own check |
| Unsafe method with `Origin` in `CORS_ORIGINS`, or same host → allowed; otherwise `403 Origin not allowed` | Not reached; the browser's Origin is the frontend's, checked by the proxy (equal to the frontend origin, `Sec-Fetch-Site` not `cross-site`) |
| Cookie `SameSite=Lax` | The cookie is first-party for the frontend origin, so it is sent on same-origin requests only |

The security property holds: a cross-site page cannot make an authenticated write, because its request either lacks the cookie (SameSite) or fails the proxy's Origin check. The proxy does not loosen the backend: it relies on the backend's existing Origin-less rule, which is intended for non-browser clients.

**Cookie behaviour** (verified against `backend/api/src/auth/session.service.ts`):
- The backend sets `HttpOnly; SameSite=Lax; Path=/; Secure` in production, plus `Domain` when `COOKIE_DOMAIN` is set.
- After the Domain rewrite, the cookie is first-party for the frontend host.
- Browsers accept `Secure` cookies on `http://localhost`, so local development works over HTTP. Other plain-HTTP hosts (LAN IPs) will drop the cookie; use localhost or HTTPS.

**Deployment:** environment per mode, Vercel variables and hosting constraints (upload size, rate-limit identity, function duration) are in [DEPLOYMENT.md](DEPLOYMENT.md).

## 9. Session and organisation context (`api/session.ts`)

- `GET /auth/session` → `SessionState`:
  - `anonymous` on 401;
  - otherwise `authenticated`, with `user`, `memberships[]`, `activeOrganizationId: string | null` and `onboardingComplete`.
- `resolveOrganizationContext(session)` returns one of:
  - `anonymous`;
  - `no-memberships`;
  - `selection-required`: memberships exist but none is active. This is normal after login (Step 0B), and the context is never auto-selected, even with a single membership;
  - `active`;
  - `stale`: the active ID is not among the memberships.
- Absent optional fields (`emailVerified`, `employeeId`) stay absent.
- Cookie presence is never treated as proof of a session; only the session endpoint decides.
- Step 2 builds the full lifecycle on this foundation; see §12.

## 10. Cold starts (Render free tier)

**Observed:**
- First request after idling: about 57–62 s (`/health` took 62.2 s on 2026-11-28).
- Warm responses: 0.5–2.5 s.
- Render spins an idle service down after about 15 minutes.

**Coordinated budgets** (`api/timeouts.ts`; checked by `tests/timeouts.test.ts`):

| Layer | Budget | Why |
|---|---|---|
| Hosting function (route `maxDuration`) | 60 s | Allowed on every Vercel plan (unverified for this project's plan; see DEPLOYMENT.md) |
| Proxy upstream timeout | 55 s | Below the function limit, so the proxy itself answers a cold start with a structured, retryable `504` |
| Browser `coldStart` | 60 s | Longer than the proxy, so the browser receives the proxy's 504 rather than abandoning a request the server is still processing |
| Browser `read` (warm) | 20 s | Warm responses take ≤ 2.5 s |
| Browser `auth` (warm) | 30 s | Login hashing (Argon2id) plus margin, after `ensureReady()` |
| Browser `transfer` | 60 s | Uploads and downloads; bounded by the proxy's 55 s when proxied |

**Flows:**
- **Reads during a cold start:** about 55 s, a proxy 504 (retryable), a 1 s backoff, then the retry succeeds once the backend is up (about 62 s). The UI shows "Waking up…" from 4 s.
- **Login and other writes (Step 2):** call `client.ensureReady()` first. It sends one `GET /health` (cold budget), at most 2 attempts, single-flight, no polling.
  - If the server is ready, the write runs with the `auth` budget against a warm server.
  - The write itself is never retried.
  - A write that times out is flagged `outcomeUnknown`, so the UI checks state before offering to try again.
- **Warmth tracking:** inferred from real responses only. Gateway statuses 502/503/504 don't count.

**Slow vs failed:** `ConnectivityMonitor` reports these states:
- `busy`;
- `waking`: slow while the backend is believed cold;
- `slow`: slow while warm;
- `unreachable`: a transport failure since the last response.

`ApiModeBanner` and `ApiQueryView` show different copy for each.

**Not done:**
- No keep-alive or health polling.
- The city's static scene never waits for API data.

## 11. Integration states (web)

`src/components/integration/states.tsx` builds on the existing primitives (`LoadingState`, `EmptyState`, `ErrorState`, `InfoNotice`):
- **`ApiQueryView`:** loading, slow, background refresh ("Updating…"), empty, sign-in required, no access, not in plan, not found, unavailable, connection problem, unexpected response (with request reference), and retry for transient errors.
- **`IntegrationPending`:** API mode, features not yet integrated.
- **`ApiModeBanner`:** cold start and outage.

City UI states arrive with Step 11 and will use the same `viewState()` classifier.

## 12. Authentication and access (Step 2)

**Sources of truth:**
- The backend session (`grooveli_session`, httpOnly, SameSite=Lax), confirmed through `GET /auth/session`.
- The frontend keeps it only in the TanStack cache (`['grooveli','api','session']`), never in Zustand or browser storage.
- Mock mode keeps its demo personas; the two paths never mix (`getAuthService()` throws outside API mode).

| Piece | Where | Role |
|---|---|---|
| `createAuthService` | domain `api/auth.ts` | login, signup, logout, switch, forgot, reset, change, verify, resend |
| `accessFromSession`, `decideRoute`, `homePathFor`, `postLoginPath`, `safeReturnPath` | domain `api/access.ts` | roles and permissions from the active membership; route decisions; open-redirect prevention |
| `createSessionEpoch` | domain `api/session-epoch.ts` | late results from an old session or organisation are discarded |
| `createAuthChannel` | domain `api/auth-channel.ts` | same-origin cross-tab "signed in / out / switched" signal (no identity) |
| `ApiAuthProvider`, `useAuth`, `useLogin` … | web `lib/auth/api-auth.tsx` | session state machine, cache reconciliation, mutations |
| `AuthBoundary`, `RouteAccessGate` | web `components/auth/auth-boundary.tsx` | protected areas and permission gate |
| Forms and views | web `components/auth/*` | login, signup, recovery, verification, account, organisation picker, homes |
| Middleware | web `src/middleware.ts` | cookie *absence* → `/login?next=…` (no network) |
| City identity | city `app/query.tsx` `useCityIdentity` | `GET /city/me` |

**Login:**
1. Validate the input.
2. `ensureReady()`.
3. `POST /auth/login` once, with the `auth` profile.
4. `GET /auth/session`; this must be authenticated, otherwise "the browser did not keep the session".
5. `applySession()`: epoch, cache reconcile, cache set.
6. Post `signed-in` to other tabs.
7. Navigate with `postLoginPath`.

If the outcome is unknown (timeout or reset), up to 2 session reads decide; the login is never resent. Errors: 401 gives the neutral "incorrect email or password"; 429 a lockout message; 403 a suspension; 400 field errors.

**Session states** (`useAuth().status`):

| State | Meaning |
|---|---|
| `loading` | Check in progress; "waking up" notice during a cold start |
| `authenticated` | Confirmed signed in |
| `anonymous` | Confirmed signed out |
| `expired` | Was signed in during this visit, now 401 |
| `unavailable` | Network, timeout or 5xx: the session is unknown, not signed out |
| `error` | Unexpected failure |

Re-checks happen on window focus, after a 401 from any private request, and on cross-tab events.

**Logout:**
1. Advance the epoch and cancel private queries.
2. `POST /auth/logout`, then a session check; 401 means confirmed.
3. Always clear local private caches and post `signed-out`.
4. Go to `/login?signedOut=1`, or `=unconfirmed` when the server didn't confirm.

The browser's Back button cannot show private data: the cache is cleared, the middleware sees no cookie, and the boundary re-checks.

**Organisation context:**
- `homePathFor`:

  | Session | Destination |
  |---|---|
  | No memberships | `/app` |
  | Memberships, none active (or stale) | `/select-organization` |
  | Active organisation | `/org` |

  Nothing is auto-selected.
- Switching is described in D73; organisation names come from the public `GET /orgs/{orgId}`.

**Access:**
- Navigation and the route gate use `ORG_NAV_SPECS` (`components/shell/org-nav.ts`) and the role → permission matrix, which mirrors the backend.
- Plan modules aren't in the session; the backend's `403 MODULE_NOT_IN_PLAN` is shown by `ApiQueryView`.
- Platform-admin status and account type aren't in the session (D78).

**Web ↔ city:**
- **Production:** the city at `/city` is the same origin as the web app, so it shares the cookie and the proxy. `GET /city/me` gives the visitor's name, level and avatar, and `null` when signed out.
- **Guests:** sign in at `/login?next=/city/…`, and the login returns there with a full page load.
- **Cross-tab signal:** the city refetches its identity on focus and on cross-tab events.
- **Standalone dev (`:3001`):** cookies on `localhost` are shared across ports, and the Vite proxy forwards the same cookie, so identity works. But `BroadcastChannel` is per-origin, so cross-tab events don't reach it; focus re-checks still do.
