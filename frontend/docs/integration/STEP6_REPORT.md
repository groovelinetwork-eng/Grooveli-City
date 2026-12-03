# Step 6: Recruitment and talent acquisition (report)

**Date:** 2026-11-30 · **Status:** implemented; targeted checks only (owner verification pending) · **Scope:** `frontend/` only; no backend, database or shared-package changes; nothing committed.

## Implemented (API mode; mock mode unchanged)

| Area | Where | Operations |
|---|---|---|
| Dashboard: open/draft/closed vacancies, applications, new to review, upcoming interviews (counts from complete lists) | `/org/recruitment` | vacancies, applications, interviews |
| Vacancies: search, status filter, sorting, create (Idempotency-Key), edit, publish, close, reopen, move to draft, delete draft — with confirmation and backend rule checks | `/org/recruitment`, `…/vacancies/[jobId]` | `GET`/`POST`/`PUT`/`DELETE …/vacancies`, `PUT …/status` |
| Pipeline: stages from backend statuses (incl. read-only withdrawn), candidate search, permitted moves only, confirmed decisions, no move before confirmation, inline backend errors | `…/pipeline` | `GET …/applications`, `POST …/applications/{id}/status` |
| Application review: status, fit at submission, history, cover note, interviews, assessment results, on-demand CV link | applicant dialog | `GET …/applications/{id}/cv` |
| Interviews: schedule (future, UTC, duration, interviewers), reschedule, cancel (confirmed), scorecards and notes | `…/interviews`, pipeline | `GET`/`POST …/interviews`, `PATCH …/interviews/{id}` |
| Talent discovery: skills, location, years, salary, work-mode filters, paging, confirmed invite to a vacancy | `…/sourcing` | `GET …/talent`, `POST …/talent/{id}/invitations` |
| Shortlists: create from the pipeline, add and remove | pipeline, `…/shortlists` | `GET`/`POST …/shortlists`, `PUT`/`DELETE …/applications/{id}` |
| Assessments: create, record 0–100 scores | `…/assessments` | `GET`/`POST …/assessments`, `POST …/results` |
| Analytics: backend metric series by date range, counts from complete lists | `…/analytics` | `GET …/recruitment/analytics` |

Decision D91. The registry marks `/org/recruitment/*` as integrated. The organisation dashboard and public job queries are refreshed after vacancy changes.

## Unsupported or deferred

- **Vacancy edits:** PUT replaces the whole vacancy (no partial update endpoint); status changes go through the lifecycle endpoint.
- **Applicant profiles:** no employer endpoint, so applicant skills are not shown. The fit score is the backend's figure at submission.
- **Talent:** no talent match score, so none is shown or computed.
- **Interviews:** no meeting links, calendar invites or delivery status. Times are entered and stored in UTC.
- **Assessments:** no candidate-side recruitment assessment flow in the contract.
- **Analytics:** derived conversion and time-to-hire figures are not shown in API mode.
- **Later steps:** hiring into HR records (Step 7) and HQ careers boards (Step 11).

## Files changed

- **Domain:** `src/api/recruitment.ts` (new), `src/api/index.ts`; `tests/recruitment.test.ts` (new).
- **Web:**
  - `src/lib/recruitment-source.ts` (new);
  - `src/lib/api/runtime.ts`;
  - `src/lib/integration/registry.ts`;
  - `src/components/recruitment/{recruitment-components.tsx, recruitment-state.tsx (new), api-talent-search.tsx (new), api-recruitment-analytics.tsx (new)}`;
  - `src/app/org/recruitment/{page, pipeline/page, interviews/page, shortlists/page, assessments/page, sourcing/page, analytics/page, vacancies/[jobId]/page}.tsx`;
  - `tests/recruitment.test.tsx` (new), `tests/auth.test.tsx` (route lists).
- **Docs:** `FEATURE_INVENTORY.md`, `DECISIONS.md`, this report.

## Checks executed (targeted only)

| Check | Result |
|---|---|
| Domain typecheck · `tests/recruitment.test.ts` | ✓ · **8 passed** |
| Web typecheck · lint | ✓ · ✓ |
| Web `tests/recruitment.test.tsx` | **7 passed** |
| Web `auth`, `integration`, `organization` tests (route lists) | **51 passed** |

Covered:
- vacancy mapping, publishing rules and lifecycle; idempotent creation; no retries;
- complete versus partial reads;
- permitted transitions only, confirmed decisions, and no move before the backend confirms;
- refused moves shown with the confirmed state kept; withdrawn and hired read-only;
- view-only access; error versus empty board;
- confirmed vacancy close; past interview times refused;
- CV link only on demand;
- employer interviews keep scorecards while the candidate endpoint stays redacted;
- talent limited to documented fields; organisation-scoped keys.

**Not executed (owner):** full suites, builds, Playwright, live checks.

## Deferred verification (owner)

```bash
cd frontend
pnpm --filter @grooveli/frontend-domain typecheck && pnpm --filter @grooveli/frontend-domain lint && pnpm --filter @grooveli/frontend-domain test
pnpm --filter @grooveli/web typecheck && pnpm --filter @grooveli/web lint && pnpm --filter @grooveli/web test
pnpm --filter @grooveli/city typecheck && pnpm --filter @grooveli/city test
pnpm --filter @grooveli/web build && pnpm --filter @grooveli/city build
pnpm --filter @grooveli/frontend-e2e test
pnpm --filter @grooveli/frontend-e2e build:api && pnpm --filter @grooveli/frontend-e2e test:api
```

## Manual browser scenarios (API mode)

1. **Create a vacancy:** create as a draft, then publish (double-click → one request). Check it appears on `/opportunities`. Close it (confirm), then reopen it.
2. **Candidate to employer:** a candidate applies (Step 3B.1). As a recruiter, the application appears in the pipeline. Move it screening → shortlisted → interview → offer (confirm), then check the candidate sees the new status.
3. **Refused move:** try an invalid move from another tab (stale state). The backend message is shown and the card stays.
4. **Interviews:** schedule an interview in the past (blocked), then in the future. Reschedule, cancel (confirm), complete a scorecard. The candidate's `/app/interviews` must not show notes or scores.
5. **Talent:** search by skills, invite to a vacancy (confirm), and check it appears in the pipeline.
6. **Access:** as a member without `recruitment.view`, recruitment pages show the access message. On a plan without recruitment, they show "isn't enabled".
7. **Switching:** switch organisation while on the pipeline. No applications from the first organisation remain.

## Known limitations and security notes

- All writes are verified against mocked backends only. Frontend permission checks are a usability aid; the backend authorises every request, and the organisation id always comes from the session.
- CV links and scorecards are never stored in the browser. Talent results keep only documented professional fields. If the backend were to send more, it is dropped, but that is not an authorisation guarantee.

## Readiness for Step 7

**Ready.** HR can build on `useOrgSource` and `OrgGate`, the organisation-scoped keys, and the complete-collection pattern. A "hire into HR" hand-off can start from applications with status `hired`.
