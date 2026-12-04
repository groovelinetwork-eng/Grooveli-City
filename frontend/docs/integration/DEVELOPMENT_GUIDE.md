# Integration development guide

How to connect a frontend feature to the Grooveli API. Read [ARCHITECTURE.md](ARCHITECTURE.md) first.

## Run locally

```bash
# Mock mode (default): no backend needed
pnpm dev:frontend

# API mode against the deployed backend (first request can take ~60 s while Render wakes up)
# frontend/web/.env.local
NEXT_PUBLIC_DATA_MODE=api
API_PROXY_TARGET=https://grooveli-city.onrender.com     # or http://localhost:4000 for a local backend
# frontend/city/.env.local
VITE_DATA_MODE=api
API_PROXY_TARGET=https://grooveli-city.onrender.com
```

The development harness at `http://localhost:3000/dev/integration` runs representative read-only requests in the current mode. It returns 404 in production builds unless `NEXT_PUBLIC_ENABLE_INTEGRATION_HARNESS=true`.

Never put test-account credentials in these files. Seed verification uses `frontend/seed-preparation/.env.verification.local`, which the apps never read.

## Regenerate API types

The source is `backend/api/openapi/openapi.json`, which the backend team owns. When it changes:

```bash
pnpm --filter @grooveli/frontend-domain api:generate   # rewrites src/api/generated/*
pnpm --filter @grooveli/frontend-domain api:check      # CI: fails if generated files are stale
pnpm --filter @grooveli/frontend-domain typecheck      # adapters flag any contract drift
```

- Never edit `src/api/generated/*` by hand, and never edit the backend spec from the frontend.
- If the spec is wrong, record it in the feature inventory under "Backend limitations" and handle it in a narrow adapter.

## Add an endpoint (pattern)

The steps below use "list my applications" (`GET /me/applications`, Step 3) as the example.

1. **Confirm the contract.** Look up the operation in `generated/operations.ts` or the [inventory](FEATURE_INVENTORY.md):

   | Field | Value |
   |---|---|
   | method and path | `GET /me/applications` |
   | auth | `session` |
   | access | `user` |
   | paginated | yes |
   | response | envelope |

2. **Adapter** (`frontend/domain/src/api/adapters.ts`, or a feature file next to it): convert the transport type to the domain type, copying fields explicitly.
   ```ts
   export type ApplicationDto = ApiSchemas['Application'];
   export function adaptApplication(dto: ApplicationDto, operation: string): Application {
     return { id: dto.id, jobId: dto.jobId, status: oneOf(dto.status, APPLICATION_STATUSES, 'application status', operation) /* … */ };
   }
   ```
   - Don't invent values: keep absent fields absent, nulls null and empty arrays empty.
   - Where the spec is looser than the domain, narrow it and throw `contractViolation(...)` for unknown values.
3. **Service method**: add it to the service interface, `createApiServices` and `createMockServices`.
   ```ts
   async listMyApplications(search, opts) {
     const page = await client.get('/me/applications', { params: { query: search }, ...opts });
     return adaptPage(page, (a) => adaptApplication(a, 'GET /me/applications'), 'GET /me/applications');
   }
   ```
   - Pass `opts.signal` through every time.
   - The mock implementation must use synthetic fixtures and throw the same `ApiError` categories as the API would (for example, `not-found`).
4. **Query factory** (`api/queries.ts`): choose the key scope from the operation.
   ```ts
   myApplications: (services, userId: string, search = {}) => ({
     queryKey: queryKeys.user(services.mode, userId, 'applications', search),
     queryFn: ({ signal }) => services.candidate.listMyApplications(search, { signal }),
     staleTime: STALE_TIME.private,
   }),
   ```
5. **Feature hook** (web `src/lib/api/hooks.ts`, or a feature folder; city `src/app/…`): wrap the factory with `useQuery`, with `enabled` set while its inputs are missing.
6. **UI:** render through `ApiQueryView`, which provides the loading, empty and error states.
7. **Registry:** when the route's feature is fully migrated, set its status in `frontend/web/src/lib/integration/registry.ts` to `integrated`, or `partial` if the page handles pending parts itself. Update [FEATURE_INVENTORY.md](FEATURE_INVENTORY.md).
8. **Tests:**
   - a domain test with a fake `fetch`: request construction, adaptation, and the error categories that matter;
   - a mock-mode test;
   - a UI test for the states.

## Query keys

| Data | Factory | Example |
|---|---|---|
| Public (no session) | `queryKeys.public(mode, resource, params)` | jobs, organisations, city world |
| The session | `queryKeys.session(mode)` | — |
| The signed-in user | `queryKeys.user(mode, userId, resource, params)` | profile, applications, notifications |
| An organisation | `queryKeys.org(mode, userId, orgId, resource, params)` | employees, vacancies, payroll |

- Always include `userId` for user and org data, and `orgId` for org data, even though the backend derives them from the cookie. This is what keeps one person's cache from showing another's.
- Keep `resource` names stable. Invalidation targets prefixes.

## Mutations

```ts
const qc = useQueryClient();
const save = useMutation({
  mutationFn: (jobId: string) => services.candidate.saveJob(jobId),
  onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.user(mode, userId, 'saved-jobs') }),
});
```

- **No retries:** mutations never retry automatically (`retry: false`).
- **Cold starts:** before a write that must not hit a cold start (login, signup, application submission), `await client.ensureReady({ signal })`. This is one bounded `GET /health`; it returns immediately when the backend is warm. Run auth writes with `timeoutProfile: 'auth'` and uploads or downloads with `'transfer'`.
- **Outcome unknown:** if `error.outcomeUnknown` is true (a write timed out or lost its connection), refresh the affected data before offering "Try again". The write may have been applied.
- **Duplicates:** for operations that document `Idempotency-Key`, generate one UUID per user action, pass it as `idempotencyKey`, and reuse it if the user retries the same action.
- **Invalidation:** invalidate the narrowest affected keys. Use `setQueryData` only when the response contains the full updated entity.
- **Honesty:** never mark a write as successful before the server confirms it, and never show a simulated success in API mode.

## Errors

- Branch on `error.category`, never on `message`. For example, `validation` uses `error.fields` for form fields, and `plan-restricted` shows the plan state.
- Show `error.message`: it is user-safe.
- Show `error.requestId` as a support reference for unexpected failures.
- Don't catch an error to return an empty array or mock data.

## Session and organisation (Step 2)

- **Reading auth state:** in components, use `useAuth()` (web, API mode) for `status`, `session` and `refresh()`. Never read the cookie, and never use the demo store in API mode.
- **Protected areas:** wrap them in `<AuthBoundary require="session" | "organization">`. Add organisation pages to `ORG_NAV_SPECS` with their permission; the route gate and the navigation both read it.
- **Private queries:** key them `queryKeys.user(mode, session.user.id, …)` or `queryKeys.org(mode, userId, orgId, …)`, and wrap the query function with `auth.epoch.guard(...)`. A response that arrives after sign-out or a switch is then discarded.
- **Auth writes:** use the hooks (`useLogin`, `useLogout`, `useSwitchOrganization`, …). They handle readiness, confirmation, cache cleanup and cross-tab events. Don't call `getAuthService()` from components.
- **Organisation context:** never pick an organisation for the user. Send them to `/select-organization?next=…` (`homePathFor`, `postLoginPath`).
- **Return paths:** only through `safeReturnPath`.
- **Live testing:** use only `pnpm --filter @grooveli/frontend-e2e test:api:live` (2 logins, credentials from the git-ignored verification file, scrubbed output, no traces). Never put credentials in tests, fixtures or env examples.

## Test both modes

- **Unit:** `pnpm --filter <pkg> test`. Domain tests use fake `fetch`. Web API-mode behaviour is tested by mocking `@/lib/config` (see `tests/api-mode.test.tsx`).
- **Live smoke** (read-only, bounded, opt-in; no credentials):
  ```bash
  GROOVELI_LIVE_API=https://grooveli-city.onrender.com/api/v1 \
    pnpm --filter @grooveli/frontend-domain exec vitest run tests/live-smoke.test.ts
  ```
- **Manual:** open `/dev/integration` in each mode, and open a not-yet-integrated route in API mode to confirm it shows **Integration pending**. In the city (API mode), panels and screens show "Coming to live mode" / "Live listings coming soon".
- **Browser journeys** (mock mode, production builds):
  ```bash
  pnpm --filter @grooveli/city build && pnpm --filter @grooveli/web build
  pnpm --filter @grooveli/frontend-e2e test   # the web server step runs `city:copy` (city build → web/public/city) itself
  ```
  7 journeys run as 8 executions: J1–J7 on desktop, where J7 skips itself, plus J7 on mobile. `web/public/city/` is generated and git-ignored; `pnpm --filter @grooveli/web city:prepare` rebuilds the city and copies it.
- **Timeout policy:** `frontend/domain/tests/timeouts.test.ts` uses fake timers and stalled responses. Never force live cold starts to test timeouts.
- **Limits:**
  - Don't create business records from tests.
  - Don't run authenticated live tests without explicit approval for that stage.
  - The login throttle is 10 per 15 minutes per IP and email.
