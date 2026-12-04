# Step 3A: Job discovery (report)

**Date:** 2026-11-29
**Status:** implemented, awaiting approval.
**Scope:** `frontend/` only. No backend, database or shared-package changes. Nothing committed.

## Features completed (API mode; mock mode unchanged)

| Feature | Route | Backend |
|---|---|---|
| Landing page: open-role and organisation counts, newest jobs, upcoming events | `/` | `GET /jobs`, `GET /orgs`, `GET /social/events` |
| Job search: keywords, district, work mode, type, level, minimum salary, sort, pagination | `/opportunities`, and the "Search all" tab in `/app/jobs` | `GET /jobs` |
| Job detail | `/opportunities/[jobId]` | `GET /jobs/{jobId}`, `GET /orgs/{orgId}` |
| Companies: search, district, pagination | `/companies` | `GET /orgs` |
| Company detail: profile, open positions, announcements, hosted events | `/companies/[orgId]` | `GET /orgs/{orgId}`, `GET /city/hq/{orgId}`, `GET /social/events` |
| Recommended jobs with explainable fit | `/app/jobs` | `GET /me/job-matches` |
| Signed-in job detail with "Your fit, explained" | `/app/jobs/[jobId]` | `GET /me/job-matches/{jobId}` |
| Saved jobs: list, save, remove | `/app/jobs`, detail pages | `GET /me/saved-jobs`, `PUT`/`DELETE /me/saved-jobs/{jobId}` |

Loading, empty, error and unavailable states use `ApiQueryView`; a failure never shows as "no results". The registry marks these routes as integrated. Decisions D79–D80.

## Tests and builds

| Check | Result |
|---|---|
| Domain | typecheck ✓ · lint ✓ · **131 passed** (+9 new: `tests/discovery.test.ts`) |
| Web | typecheck ✓ · lint ✓ · **92 passed** (+7 new: `tests/discovery.test.tsx`) |
| City | typecheck ✓ |
| Web build (mock) and API-mode builds | ✓ |

The new tests cover: query mapping, pagination, the empty state and error-vs-empty, not-found, the companies list, ranked matches with fit, a single save (PUT) and remove (DELETE), a failed save that is not retried, the backend's reason when matches can't be computed, and user-scoped keys.

## Live verification (read-only, no sign-in, no writes)

The run used the API-mode production build through the local proxy against the deployed backend:
- **Landing:** "Open roles 32 · Organisations 9", 4 newest jobs, no demo badge.
- **`/opportunities`:** 32 jobs over 3 pages; the Technology Hub filter gives 9 (a server-side query).
- **Job detail:** Data Analyst, with responsibilities and the sign-in-to-check-fit prompt.
- **`/companies`:** 9 companies; Amberline Health shows 4 open positions.

17 read requests in total, 0 writes. The first 3 returned the proxy's 504 during a backend cold start and then succeeded on the automatic read retry, as designed.

## Remaining limitations

- **Signed-in features not run live:** matches and saved jobs need a session, and repeating authentication wasn't in scope; the save/unsave writes are unauthorised live. They are tested locally only.
- **Company cards:** no open-role count, because `GET /orgs` doesn't include one.
- **Hosted events:** taken from the first 100 public events.
- **Job sorting:** recent and salary only, as the backend supports. Match ranking is the Recommended tab.
- **Applying:** applying from the job detail is explicitly marked for the next update (Step 3B).

## Files changed

- **Domain:** `src/api/{services, queries, index, candidate-jobs (new)}.ts`; `tests/discovery.test.ts` (new).
- **Web:**
  - `src/components/jobs/api-job-views.tsx` (new), `src/components/home/home-live.tsx` (new);
  - `src/lib/api/{hooks, runtime, candidate-hooks (new)}.ts`, `src/lib/integration/registry.ts`;
  - pages `(public)/page.tsx`, `(public)/opportunities/{page,[jobId]/page}.tsx`, `(public)/companies/{page,[orgId]/page}.tsx`, `app/jobs/{page,[jobId]/page}.tsx`;
  - `tests/discovery.test.tsx` (new).
- **Docs:** `FEATURE_INVENTORY.md`, `DECISIONS.md` (D79–D80), this report.

## Readiness for Step 3B

**Ready.** Applications, interviews, the candidate profile and CV can build on `candidate-jobs`, the user-scoped hooks and the signed-in job detail, which already reserves the place for applying.
