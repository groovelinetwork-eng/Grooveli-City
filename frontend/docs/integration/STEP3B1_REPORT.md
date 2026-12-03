# Step 3B.1: Candidate application journey (report)

**Date:** 2026-11-29 · **Status:** implemented, awaiting approval · **Scope:** `frontend/` only; no backend, database or shared-package changes; nothing committed.

## Completed (API mode; mock mode unchanged)

| Feature | Where | Backend |
|---|---|---|
| Apply: cover note, review, confirm; already-applied and closed-job states; XP shown only when awarded | `/app/jobs/[jobId]` | `POST /jobs/{jobId}/applications` |
| Application history: status, pipeline progress, history timeline, cover note, pagination | `/app/applications` | `GET /me/applications` |
| Withdraw (submitted to offer only), with confirmation | `/app/applications` | `POST /me/applications/{id}/withdraw` |
| Interviews: time, duration, format, interviewers, status; virtual-HQ link into the city | `/app/interviews` | `GET /me/interviews` |
| CV metadata in the apply confirmation (a CV is not required by the backend) | apply dialog | `GET /me/cv` |
| Dashboard: application total and latest statuses, upcoming interviews, level and XP | `/app` | `GET /me/applications`, `/me/interviews`, `/me/progress` |

Code: `domain/src/api/candidate-applications.ts`, `web/src/lib/api/application-hooks.ts`, `web/src/components/applications/api-application-views.tsx`. Pages branched by mode: `app/app/{applications,interviews}/page.tsx`; dashboard cards added to `AccountHome`; apply added to `ApiCandidateJobDetail`. E2E: `api-applications.spec.ts` (mocked) and `api-applications.live.spec.ts` (read-only), registered in both Playwright configs. Registry: `/app/applications` and `/app/interviews` are integrated. Decisions D81–D82.

**Safety:** one submission per action (double clicks blocked, never auto-retried); uncertain outcomes and duplicates are reconciled through `GET /me/applications`; caches change only after the server confirmed. Queries are user-scoped and epoch-guarded. Failures show as errors, never as "no applications".

## Tests

| Check | Result |
|---|---|
| Domain | typecheck ✓ · lint ✓ · **140 passed** (+9: `tests/applications.test.ts`) |
| Web | typecheck ✓ · lint ✓ · **100 passed** (+8: `tests/applications.test.tsx`) |
| City | typecheck ✓ |
| Builds | web (mock) ✓ · API-mode web + city ✓ |
| Simulated browser journey (`e2e/tests/api-applications.spec.ts`, mocked backend) | **1 passed**: discovery → detail → apply (double click sends 1 POST) → applied state → /app/applications → dashboard |

Covered: a single submission with the idempotency key, double-click prevention, 409 duplicate and dropped-connection/504 reconciliation, definite failures not retried (closed job, rate limit, validation), status mapping and unknown-status rejection, withdraw once, interview and CV field filtering, error messages, empty vs error.

## Live verification

One candidate login via the bounded runner (`e2e/tests/api-applications.live.spec.ts`, `test:api:live -g reads`); every non-GET request except sign-in was aborted in the browser. **Blocked writes: none attempted. 12 reads.** Total live logins across Step 2–3B.1: 3.

| Read | Result |
|---|---|
| `GET /me/applications` | 200 · 0 applications (empty state rendered) |
| `GET /me/interviews` | 200 · 0 interviews (empty state rendered) |
| `GET /me/cv` | 200 · no CV on file |
| `GET /me/progress` | 200 · level present (dashboard card rendered) |
| `GET /me/job-matches` | 200 · 32 ranked matches |
| `GET /me/saved-jobs` | 200 · 0 saved |

The live test candidate has no applications or interviews, so populated cards were verified only with the mocked backend.

## Limitations

- Submission and withdrawal are not run live (business writes not authorised); tested locally and in the mocked journey.
- Job titles on application/interview cards come from the public job detail; a job that is no longer published shows "Job no longer listed".
- Application lookup for a job scans up to 200 recent applications (4 × 50).
- Interview practice history and the "Practise an interview" shortcut stay in mock mode (missions are a later step).

## Remaining work

- **Step 3B.2:** candidate profile and onboarding, the CV page with upload/remove.
- Later steps: notifications, missions, learning, career-center AI.
