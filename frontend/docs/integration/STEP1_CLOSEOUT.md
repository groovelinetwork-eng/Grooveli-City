# Step 1 closeout report

**Date:** 2026-11-29
**Scope:** the focused closeout requested in the Step 1 review. The accepted architecture is unchanged.
**Not done, by instruction:** no Step 2 work, no backend or shared-package changes, no live authenticated or state-changing requests, and nothing committed.

## 1. Timeout and cold-start policy

**Problem:**
- The browser timeout (30 s) was shorter than the cold start (about 62 s), so the browser abandoned requests the backend would still complete. That is dangerous for login.
- The proxy budget (65 s upstream, 70 s function) exceeded the historical 60 s Hobby function limit.
- The deadline didn't cover reading the response body.

**Changes:**
- **Coordinated budgets** (`frontend/domain/src/api/timeouts.ts`):

  | Layer | Budget |
  |---|---|
  | Hosting function (`maxDuration`) | 60 s |
  | Proxy upstream timeout (`API_PROXY_TIMEOUT_MS`, capped) | 55 s |
  | Browser cold start | 60 s |
  | Browser warm read | 20 s |
  | Auth | 30 s |
  | Transfer | 60 s |

  Each layer fails before the one above it, so a cold first read gets a structured, retryable 504 at about 55 s, and the query retry succeeds after the backend wakes. Tests assert this ordering.
- **Profile choice:** cold-start budgets apply automatically when no real backend response has been seen in 10 minutes. Gateway 502/503/504 don't count as responses. An explicit profile can never shorten a cold start.
- **Body:** the deadline covers reading the response body; a stalled body is cancelled. Caller cancellation is honoured throughout.
- **`client.ensureReady()`:** one on-demand `GET /health`.
  - At most 2 attempts.
  - Single-flight across callers.
  - Immediate when warm.
  - No background polling.

  Step 2 will call it before login.
- **Writes:** a write that times out or loses its connection is `outcomeUnknown`, with a message telling the user to check before trying again. Writes are never retried.
- **Slow vs failed:** the connectivity monitor reports `waking` (slow while cold), `slow` (slow while warm) and `unreachable`. The banner copy differs for each.
- **Tests:** `tests/timeouts.test.ts` adds 13 tests: fake timers, stalled bodies, readiness bounds, no keep-alive, and the ordering of the budgets. No live cold starts were forced.

## 2. Proxy review

| Item | Finding | Evidence |
|---|---|---|
| Upstream fixed by server configuration | OK. `Host`/`X-Forwarded-Host` can't redirect it | new test |
| Documented-operation allow-list | OK | existing tests |
| Path and query forwarding | OK. **Added:** an 8 KB URL limit (414) | new test |
| Method preservation (GET, POST, PUT, PATCH, DELETE; GET carries no body) | OK | new test |
| Session cookie forwarding | OK. Only `grooveli_session` is sent | existing test |
| Multiple Set-Cookie; logout expiry; security attributes | OK. Order kept; `Expires`, `Max-Age`, `HttpOnly`, `Secure`, `SameSite` and `Path` kept; `Domain` stripped; non-session cookies dropped | new test |
| Same-origin write protection | OK | existing tests |
| Private caching | OK. `private, no-store` | new test |
| Credential leakage | None. Upstream error bodies pass through unchanged; the proxy never logs or echoes cookies | new test |
| Upstream errors and redirects | Statuses and bodies pass through; 3xx becomes 502 and is never followed; the timeout is now 55 s (504) | tests |
| Client-supplied forwarding/IP headers | **Never forwarded** (`X-Forwarded-*`, `Forwarded`, `X-Real-IP`, `CF-Connecting-IP`, `True-Client-IP`), so clients can't spoof rate-limit identity | new test |
| Backend cross-site protection | Satisfied. The proxy enforces Origin and `Sec-Fetch-Site` itself, then relies on the backend's existing Origin-less rule. The full mapping is in ARCHITECTURE §8. | `backend/api/src/bootstrap.ts` reviewed |

No security check was weakened.

## 3. Documentation location and Git tracking

- Moved `ARCHITECTURE`, `DEVELOPMENT_GUIDE`, `FEATURE_INVENTORY` and `STEP1_REPORT` to `frontend/docs/integration/`.
- Added `README`, `DECISIONS` (D55–D69), `DEPLOYMENT` and this report.
- **Root `.gitignore`:** one narrow exception, `!/frontend/docs/`, after the existing `docs/` rule. The root `docs/` folder stays ignored.
- **Verification:**
  - `git check-ignore -v frontend/docs/integration/ARCHITECTURE.md` reports nothing (exit 1, so not ignored);
  - `git check-ignore -v docs/DECISION_LOG.md` still reports `.gitignore:9:docs/`;
  - `git status` lists `frontend/docs/` as untracked, ready to add.
- References updated in `frontend/README.md`, `next.config.mjs`, the route registry, the legacy service error message and the domain package description.

## 4. Corrected regression counts

The suite has **7 journeys and 8 executions**:
- desktop runs J1–J7, and J7 skips itself there because it is mobile-only;
- mobile runs J7.

The Step 1 report wrongly said "7 journeys" next to 8 outcomes; that is now corrected.

| Run | Passed | Failed | Skipped |
|---|---|---|---|
| Step 1, first run | 2 | 5 | 1 |
| Step 1, with manual city copy | 6 | 1 | 1 |
| **Closeout** | **7** | **0** | **1** (J7 desktop, by design) |

## 5. Local city setup and the J1 test

- `frontend/web/scripts/prepare-city.mjs` gained `--skip-build`. It is exposed as two scripts:
  - `pnpm --filter @grooveli/web city:prepare`: builds the city and copies it;
  - `pnpm --filter @grooveli/web city:copy`: copies an existing build, and fails clearly if there is none.
- The Playwright web server now runs `city:copy && next start`, so no manual copying is needed.
- `frontend/web/public/city/` is git-ignored (`frontend/web/.gitignore`).
- **J1:** "Places (P)" still exists but moved into the HUD **Menu** panel (`dcb04d4`). J1 now opens Menu, then Places, then Technology Hub, which is the same user capability with the same assertions. A trace confirmed J1 ran the 3D path.

## 6. API-mode isolation

| Area | Before | Now |
|---|---|---|
| Middleware | A leftover demo cookie acted as a sign-in (redirects) | Pass-through in API mode; pages show their gate |
| `/dashboard` | Not under a gated layout; redirected by demo persona | Gated ("Workspace routing: coming to live mode") |
| Web → city link | Carried the demo persona's avatar | No demo avatar in API mode |
| Shared layouts, nav badges, dashboard summaries, persona controls | Inside gated layouts (verified) | Unchanged |
| City identity | Read the demo bridge (name, level) | Bridge ignored, so the user shows as Guest |
| City world data | Fixture vacancies, announcements, directory, events, job counts and organisation profiles | `pendingWorldData()`: building branding only |
| City panels (district, building, HQ stations, AI Center lists, notifications, people) | Fixture listings | "Coming to live mode" notice, with web links kept |
| 3D screens (HQ careers, notices and directory; mall top jobs; AI Center wall, lab and certificates) | Fixture listings | "Live listings coming soon" / generic labels |
| Simulated named presence | Listed fixture people | Not started; ambient figures remain |
| Static geometry, buildings, materials, branding, games ("Coming soon"), markets (labelled simulated) | — | Unchanged |

**Mock mode is unchanged.** The existing 7 journeys and all unit tests pass.

**Browser verification** (API mode, no backend target):
- `/app`, `/dashboard`, `/org/payroll` and `/app/applications`, with a demo cookie set, all showed the pending state. No "My workspace" link, no demo footer, no external requests.
- City in 3D and 2D: the stored "Demo Persona" bridge was ignored (Guest). The district and notification panels showed the pending notice.

**Limitation:** in headless software rendering the 3D scene had not finished loading when screenshots were taken. The 3D *texture* changes (HQ, mall and AI Center screens) are covered by typecheck and build, but were not visually inspected. The HUD and panels were.

## 7. Final automated results

| Check | Result |
|---|---|
| Domain | typecheck ✓ · lint (tsc) ✓ · **97 tests passed** (+5 opt-in live smoke tests skipped) |
| Web | typecheck ✓ · lint ✓ · **54 tests passed** |
| City | typecheck ✓ · lint ✓ · **134 tests passed** |
| `api:check` | Up to date (205 operations) |
| City build | ✓; private-data bundle check ✓; main chunk 244.3 kB (75.7 kB gzip) |
| Web build | ✓ (68 pages, `ƒ /api/v1/[...path]`, `/dev/integration`) |
| Production harness | Rebuilt and served with `next start` on the closeout code: `/dev/integration` → **404**, `/help` → 200, unconfigured proxy → 503 |
| E2E (mock, production builds) | 7 passed · 0 failed · 1 skipped (by design) |
| Pre-existing failures remaining | None |

## 8. Files

**Changed in the closeout:**
- **Domain:** `src/api/{timeouts.ts (new), client.ts, connectivity.ts, errors.ts, types.ts, view-state.ts, proxy.ts, index.ts}`; `tests/{timeouts.test.ts (new), api.test.ts, proxy.test.ts}`; `package.json` (description).
- **Web:**
  - `src/app/api/v1/[...path]/route.ts`, `src/app/dashboard/page.tsx`, `src/middleware.ts`;
  - `src/lib/{city-link.ts, config.ts, api/runtime.ts, integration/registry.ts, services/http.ts}`;
  - `src/components/integration/states.tsx`;
  - `scripts/prepare-city.mjs`, `package.json`, `.gitignore`, `.env.example`, `next.config.mjs`;
  - `tests/api-proxy-route.test.ts`.
- **City:**
  - `src/app/{liveData.ts (new), App.tsx, config.ts}`;
  - `src/services/{world-data.ts, api.ts}`, `src/ui/panels.tsx`;
  - `src/scene/{hq/hqTextures.ts, city/textures.ts, ai/aiTextures.ts, ai/AiCenter.tsx}`;
  - `vite.api-proxy.ts`, `.env.example`;
  - `tests/api-mode.test.tsx` (new).
- **E2E:** `playwright.config.ts`, `tests/journeys.spec.ts` (J1).
- **Docs:** `frontend/docs/integration/*` (moved and new); `frontend/README.md`; root `.gitignore` (one exception line).

## 9. Readiness for Step 2

**Ready.** Step 2 can build on:
- `client.ensureReady()` before login;
- the `auth` timeout profile;
- `outcomeUnknown` handling;
- the reviewed proxy cookie path (Set-Cookie rewrite and logout expiry);
- the session and organisation foundation.

**Open items, none blocking Step 2:**
- the Vercel environment variables (DEPLOYMENT.md);
- Vercel function duration and body limits, which are unverified;
- rate-limit identity behind the proxy (backend decision);
- the backend data corrections BCR-01…07.
