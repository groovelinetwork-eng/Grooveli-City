# Step 1: Frontend integration foundation (implementation report)

**Date:** 2026-11-28
**Status:** implemented, awaiting review. Step 2 has not started.
**Scope:** `frontend/` only. No backend, schema, migration, seed or `packages/shared` changes; no live writes; nothing committed.

## 1. Summary

Both apps now share one typed integration foundation (`@grooveli/frontend-domain/api`):
- a fetch-based REST client generated against the backend's OpenAPI document;
- one error model;
- mock and API services behind the same interfaces;
- TanStack Query with mode, user and organisation-scoped keys;
- a session and organisation model that never auto-selects an organisation;
- cold-start handling;
- a same-origin `/api/v1` proxy (Next.js route, plus a Vite plugin for standalone city development).

**Representative reads:** five operations (jobs list, job detail, organisation detail, city world, and the bare `/games` response) work end to end against the live backend.
- In tests: through the services and adapters, live.
- In the browser: the development harness `/dev/integration`, via the proxy.

**Modes:**
- In API mode, every unintegrated route shows an honest "coming to live mode" state instead of mock records.
- Mock mode is unchanged.

**Prepared, not wired:**
- **Session:** typed, tested and queryable, but it doesn't drive routing yet (Step 2).
- **City:** has the provider, hooks and proxy, but the scene still uses fixtures (Step 11).
- **Product pages** (`/opportunities`, `/companies`): still show "pending" in API mode (Step 3).

## 2. Changes

| Area | Files |
|---|---|
| Shared foundation | `frontend/domain/src/api/`: `client.ts`, `errors.ts`, `connectivity.ts`, `types.ts`, `mode.ts`, `query.ts`, `queries.ts`, `session.ts`, `adapters.ts`, `services.ts`, `view-state.ts`, `proxy.ts`, `operation-info.ts`, `index.ts`, `generated/{openapi,operations,bare-responses}.ts` |
| Generator | `frontend/domain/scripts/generate-api.mjs`; scripts `api:generate`, `api:check`; exports `./api`, `./api/proxy` |
| Web | New: `src/app/api/v1/[...path]/route.ts`, `src/app/dev/integration/{page,harness}.tsx`, `src/lib/api/{runtime,hooks}.ts`, `src/lib/integration/registry.ts`, `src/components/{query-provider.tsx,integration/states.tsx}`. Modified: `lib/config.ts`, `lib/services/{index,http}.ts` (legacy generic adapter replaced), `components/providers.tsx`, `components/shell/site-chrome.tsx`, the layouts for `(public)`, `app`, `org` and `onboarding`, `globals.css` (2 banner rules), `next.config.mjs` (mode guard), `.env.example` |
| City | New: `src/app/query.tsx`, `src/services/api.ts`, `vite.api-proxy.ts`. Modified: `src/main.tsx` (provider only), `src/app/config.ts`, `src/vite-env.d.ts`, `vite.config.ts` (proxy plugin, mode guard), `tsconfig.json` (include the plugin), `.env.example` |
| Tests | Domain: `tests/{api.test.ts, proxy.test.ts, api-types.check.ts, live-smoke.test.ts}`. Web: `tests/{integration.test.tsx, api-mode.test.tsx, api-proxy-route.test.ts}`; `services.test.ts` and `setup.ts` adjusted. City: `tests/{integration.test.tsx, vite-proxy.test.ts}` |
| Docs | `frontend/docs/integration/{ARCHITECTURE, FEATURE_INVENTORY, DEVELOPMENT_GUIDE, STEP1_REPORT}.md` (moved here from the git-ignored `docs/integration/` in the closeout); decisions D55–D63 in [DECISIONS.md](DECISIONS.md); `frontend/README.md` |

The 3D scene, assets and materials are untouched. The only city change outside configuration is wrapping `<App/>` in `CityQueryProvider` in `main.tsx`.

## 3. Dependencies added

| Package | Where | Why |
|---|---|---|
| `@tanstack/react-query` 5.107.1 | web, city | Server-state layer (master scope §5) |
| `@tanstack/query-core` 5.107.1 | domain | Framework-agnostic retry policy and cleanup helpers; same version, so pnpm resolves one copy |
| `openapi-typescript` 7.13.0 (dev) | domain | Generates transport types from OpenAPI with no runtime code |

All three versions were released at least two weeks before installation. No other dependency changes; the lockfile also records a peer-resolution update for Next.js.

## 4. Verification

| Check | Result |
|---|---|
| Baseline before changes | typecheck clean in 3 packages; tests: domain 25, web 36, city 128 (all pass); web and city builds pass |
| Typecheck, after | domain, web, city: pass |
| Lint, after | web, city: pass. Domain lint is `tsc`: pass. |
| Unit tests, after | domain **78** (+5 live-smoke tests skipped by default) · web **54** · city **132**: all pass |
| `api:check` | Generated contract up to date (205 operations: 198 enveloped, 7 bare) |
| City build | Pass; private-data bundle check passes; the operation catalogue and proxy are not in the bundle |
| Web build | Pass; `ƒ /api/v1/[...path]`; `/dev/integration` returns 404 in production |
| Live smoke (read-only, 6 GETs, no credentials) | `/health` (cold start 62.2 s); `GET /jobs` 32 published, `hasNextPage`; `GET /orgs/{orgId}` (organisation taken from the job list); `GET /city/world` 9 HQs, 7 events, no private fields; `GET /games` bare list, 5 × coming-soon; missing job → 404 `NOT_FOUND` with request ID; `GET /auth/session` → anonymous |
| Browser, API mode (live via proxy) | Harness rendered all 5 cards from live data. `/opportunities`, `/login` and `/` showed "coming to live mode"; `/org/payroll` redirected by the existing demo middleware to the `/login` pending page. `/help` rendered normally. Proxy from the browser origin: `/api/v1/jobs` 200 (`public, max-age=30`), undocumented path 404, `/auth/session` 401 `private, no-store`. City standalone (`:3101`, Vite proxy) `/api/v1/city/world` 200 with 9 HQs. No browser request went to the backend origin directly. |
| E2E, mock mode (7 journeys = **8 executions**: J1–J7 on desktop, where J7 skips itself as mobile-only, plus J7 on mobile; production builds) | First run: 2 passed, 5 failed, 1 skipped. The failures were because `next start` serves `/city` from `web/public/city`, which only the Vercel build creates (rewrite introduced in commits `5e174ae`, `1665859`, `8f50c5c`). With that copy made, as on Vercel: **6 passed, 1 failed, 1 skipped (8 executions)**. J1 failed at "Places (P)", which moved from the HUD into the Menu panel in commit `dcb04d4`. Both failures predate Step 1. *Corrected in the closeout; the original report said "7 journeys" while listing 8 outcomes. Both issues are now fixed; see [STEP1_CLOSEOUT.md](STEP1_CLOSEOUT.md).* |

Screenshots (local only) are in the session scratchpad. They are not committed.

## 5. Decisions made independently (D55–D63)

1. **Location of the foundation:** extend `frontend/domain` with `/api` (browser-safe) and `/api/proxy` (server-only), rather than adding a package.
2. **Type generation:** `openapi-typescript` plus a small generator for the operation catalogue. Envelope handling follows the documented contract per operation.
3. **Same-origin proxy rather than a Next.js rewrite.** A rewrite would forward the browser `Origin`, which the backend's CSRF check rejects. It would also pass the cookie `Domain` through, and it can't restrict paths. The proxy enforces its own same-origin check.
4. **Timeouts:** 30 s request timeout, slow signal at 4 s, at most 2 retries for safe reads, never for writes, and no keep-alive pings. *(Superseded in the closeout by coordinated profiles: 20 s warm read, 60 s cold start, 30 s auth, 55 s proxy, 60 s function. See ARCHITECTURE §10.)*
5. **Production deployments must set the data mode explicitly**; local builds still default to mock.
6. **API mode hides every unintegrated route.** This includes the home page, which renders fixture jobs and events.
7. **Legacy generic `POST /{group}/{operation}` adapter removed.** API-mode legacy calls now reject without a network request.
8. **Session:** `selection-required` whenever no organisation is active, even with one membership.
9. **The city bridge** (the demo store published to the city) is disabled in API mode.

## 6. Known limitations and production requirements

**Production routing:** not verified on Vercel. Before an API-mode deployment:
- set `NEXT_PUBLIC_DATA_MODE`, `VITE_DATA_MODE` and server-side `API_PROXY_TARGET`;
- confirm the plan allows the route's `maxDuration` *(reduced to 60 s in the closeout; see DEPLOYMENT.md)*;
- note the ~4.5 MB request-body limit, below the 10 MB HR-document uploads (needs a direct-upload path in Step 7);
- decide with the backend team how throttles are keyed behind the proxy (all users share the frontend's egress IP).

**Vercel production builds:** these now **require** `NEXT_PUBLIC_DATA_MODE` (and `VITE_DATA_MODE`) to be set explicitly. Set them to `mock` to keep the current demo deployment working.

**Other limitations:**
- *(Resolved in the closeout)* The integration docs were in the git-ignored `docs/` folder. They now live in `frontend/docs/integration/`, which is tracked.
- The existing demo middleware still routes `/app` and `/org` by demo cookie. In API mode those routes redirect to `/login`, which shows the pending state. Real session routing is Step 2.
- *(Resolved in the closeout)* In API mode the city no longer reads the bridge, and it withholds fixture business data from panels and screens (see STEP1_CLOSEOUT.md §6).
- City UI states for API data are not built yet (Step 11). The shared `viewState()` classifier is ready.
- The city's main chunk grew 204.5 → 240.5 kB (gzip 62.9 → 74.5 kB): TanStack Query plus the API layer. The 3D chunks are unchanged.
- Backend data issues BCR-01…14 remain; see the inventory's limitations table.

## 7. Readiness for Step 2

**Ready.** Step 2 can build login, logout, signup, recovery, session restoration, route protection and organisation selection on:
- `sessionQuery`;
- `resolveOrganizationContext`;
- `reconcileSessionCache`;
- the typed `client.post('/auth/login' | '/auth/logout' | …)`;
- the proxy's cookie handling;
- the `rate-limited` and `unauthenticated` states.

Step 2 will exercise real sign-in through the proxy for the first time; Step 1 verified it with unit tests only. Live authenticated checks need the Step 2 authorisation, and must respect the login throttle of 10 per 15 minutes.
