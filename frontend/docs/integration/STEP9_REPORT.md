# Step 9: Engagement and workforce analytics (report) + Steps 7–9 verification handoff

**Date:** 2026-11-30 · **Status:** implemented; targeted checks only. The combined Steps 7–9 verification is the owner's. **Scope:** `frontend/` only; no backend, database or shared-package changes; nothing committed.

## 1. Engagement (API mode; mock mode unchanged)

| Area | Where |
|---|---|
| Summary: open surveys, awaiting you, upcoming activities, active initiatives, recognitions ("—" when not available) | `/org/engagement` |
| Announcements: audiences all, department, public HQ; publish, edit, delete (confirmed; the public-audience confirmation says it is public); plain-text bodies | `/org/engagement` |
| Recognition: wall, send (recipient by employee id; you can't pick yourself), applause | `/org/engagement/recognition` |
| Surveys: create (draft or open), open and close (confirmed), 1–5 scale and text questions, answer once, "You answered" from `respondedByMe`, aggregate results for managers | `/org/engagement/surveys` |
| Feedback: submit (named or anonymous), manager list with status (author only when named) | `/org/engagement/feedback` |
| Activities: list, create (managers), RSVP and cancel | `/org/engagement/activities` |
| Culture initiatives: create, owner-recorded progress and status | `/org/engagement/culture` |
| Self-service: latest announcements, recognition received, surveys awaiting you | `/org/me` |

## 2. Workforce analytics

`/org/analytics` shows the backend's `GET /orgs/{orgId}/analytics/workforce` metrics for an optional date range:
- **Counts:** headcount by department, location, type and status.
- **Movement:** hires and exits per month, and turnover %.
- **Leave and attendance:** approved leave days, and 30-day attendance.
- **Performance:** average rating by department.
- **Payroll:** gross per month (from approved previews), shown only with `payroll.view`.

Single-value metrics are shown as figures and series as charts, each with a table view. CSV export uses the same filtered set.

## 3. Integrated API operations

- **Announcements:** `GET`/`POST /orgs/{orgId}/engagement/announcements`, `PUT`/`DELETE …/{id}`.
- **Recognition:** `GET`/`POST …/recognition`, `POST …/{id}/reactions`.
- **Surveys:** `GET …/surveys`, `PUT …/surveys/{id}`, `POST …/{id}/responses`.
- **Feedback:** `GET`/`POST …/feedback`, `PUT …/{id}/status`.
- **Activities:** `GET …/activities`, `PUT …/{id}`, `PUT`/`DELETE …/{id}/rsvps/me`.
- **Initiatives:** `GET …/initiatives`, `PUT …/{id}`.
- **Analytics:** `GET …/analytics/workforce`.

## 4. Workflows

- **Org admin and HR manager** (`engagement.manage`, `analytics.view`): everything above.
- **Payroll officer:** participates; sees analytics (`analytics.view`).
- **Managers, employees and recruiters:** participate (announcements, recognition, surveys, feedback submission, activities). Managers get no organisation-wide engagement or analytics access beyond what the backend grants.
- **Plans:** the backend's module gate applies (`OrgGate` with the subscription's modules). The self-service card hides when engagement is unavailable.

## 5. Survey confidentiality and feedback visibility

- **Results:** only `engagement.manage` receives `results`. They are aggregates: an average and a per-score count for scale questions, and text answers with no author or time. The adapter keeps nothing per respondent.
- **Anonymous surveys:** the backend hides results until 5 responses. The UI states this rule but doesn't promise statistical anonymity, and a non-anonymous survey says the people team can see who answered.
- **Feedback:** only `engagement.manage` can list it. `author` is null for anonymous items, and the adapter forces null again. The submission form says what anonymous means here, and that this is not performance feedback.

## 6. Analytics data sources and derived figures

All metrics are computed by the backend; the browser derives none. The engagement summary counts come from complete lists ("—" when unavailable). There are no engagement, satisfaction, productivity or attrition scores, and no synthetic eNPS or trends in API mode.

## 7. Unsupported or deferred

- **No endpoint:** scheduled announcements, survey removal, response editing, activity deletion, initiative deletion, and a feedback reply thread.
- **Your own RSVP state across visits:** RSVPs are membership ids the session doesn't expose, so the page shows your RSVP only for the current visit.
- **Analytics filters:** only a date range is available, so there are no department or location filters.
- **Later steps:** public social and events (Step 10); city and HQ (Step 11).

## 8. Files changed

- **Domain:** `src/api/engagement.ts` (new), `src/api/index.ts`, `src/format.ts` (`toCsv` hardening); `tests/engagement.test.ts` (new).
- **Web:**
  - `src/lib/engagement-source.ts` (new), `src/lib/api/runtime.ts`, `src/lib/integration/registry.ts`;
  - `src/components/engagement/api-engagement-views.tsx` (new), `src/components/hr/api-self-service.tsx`, `src/components/auth/account-views.tsx` (one sentence);
  - `src/app/org/engagement/{page, recognition/page, feedback/page, activities/page, surveys/page, culture/page}.tsx`, `src/app/org/analytics/page.tsx`;
  - `tests/engagement.test.tsx` (new), `tests/mock-org-pages.test.tsx` (engagement and analytics);
  - `tests/{auth, integration, api-mode}.test.tsx`: engagement and analytics are now integrated; the pending-state examples use `/org/hq` (Step 11).
- **Docs:** `FEATURE_INVENTORY.md`, `DECISIONS.md`, this report.

## 9. Targeted checks executed

| Check | Result |
|---|---|
| Domain typecheck · `tests/engagement.test.ts` + `tests/domain.test.ts` (CSV) | ✓ · **32 passed** |
| Web typecheck · lint | ✓ · ✓ |
| Web `tests/engagement.test.tsx` | **8 passed** |
| Web `tests/mock-org-pages.test.tsx` (mock mode forced, no API calls) | **8 passed** |
| Web `hr`, `payroll`, `auth`, `integration`, `components`, `api-mode` tests | **68 passed** |

A bug found and fixed while testing: the recognition form could keep the caller as the default recipient because the list loaded before the caller's own record. The backend and validation would have refused it, but the form now always picks from the eligible list.

**Not executed (owner):** everything in section 11.

## 10. Known limitations

- All engagement writes are verified against mocked backends only.
- The backend currently gives `analytics.view` only to roles that also have `payroll.view`. The frontend still hides payroll metrics without `payroll.view`.
- Average rating by department is shown to payroll officers through `analytics.view`. It is an aggregate with small groups suppressed by the backend.

## 11. Combined Steps 7–9 verification (PowerShell, from `frontend\`)

```powershell
# 0. Clean environment
Remove-Item Env:NEXT_PUBLIC_DATA_MODE, Env:VITE_DATA_MODE, Env:NEXT_DIST_DIR -ErrorAction SilentlyContinue

# 1. Unit tests, typechecks and lint in MOCK mode
$env:NEXT_PUBLIC_DATA_MODE = 'mock'; $env:VITE_DATA_MODE = 'mock'
pnpm --filter @grooveli/frontend-domain typecheck; if ($?) { pnpm --filter @grooveli/frontend-domain lint }; if ($?) { pnpm --filter @grooveli/frontend-domain test }
pnpm --filter @grooveli/web typecheck; if ($?) { pnpm --filter @grooveli/web lint }; if ($?) { pnpm --filter @grooveli/web test }
pnpm --filter @grooveli/city typecheck; if ($?) { pnpm --filter @grooveli/city lint }; if ($?) { pnpm --filter @grooveli/city test }

# 2. Fresh MOCK production builds (city build includes the private-data bundle check)
Remove-Item -Recurse -Force web\.next, city\dist -ErrorAction SilentlyContinue
pnpm --filter @grooveli/city build; if ($?) { pnpm --filter @grooveli/web build }

# 3. Complete MOCK browser regression (serves the fresh mock builds)
pnpm --filter @grooveli/frontend-e2e test

# 4. Fresh API-mode builds (the script sets VITE_DATA_MODE=api, NEXT_PUBLIC_DATA_MODE=api, NEXT_DIST_DIR=.next-api itself)
Remove-Item Env:NEXT_PUBLIC_DATA_MODE, Env:VITE_DATA_MODE -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force web\.next-api, city\dist-api -ErrorAction SilentlyContinue
$env:NEXT_PUBLIC_DATA_MODE = 'api'; $env:VITE_DATA_MODE = 'api'
pnpm --filter @grooveli/frontend-e2e build:api

# 5. Complete simulated-API browser regression (mocked backend, no live calls)
pnpm --filter @grooveli/frontend-e2e test:api

# 6. Clean up
Remove-Item Env:NEXT_PUBLIC_DATA_MODE, Env:VITE_DATA_MODE, Env:NEXT_DIST_DIR -ErrorAction SilentlyContinue
```

The city's private-data check (`check:bundle`) scans the mock `dist` build only; there is no equivalent script for `dist-api`.

## 12. Manual verification scenarios (simulated API first; live writes need separate authorisation)

**HR:**
- Create an employee (no account or membership is created) and edit their manager.
- An employee's own record resolves through `/me/employee`; a non-employee member sees the explanation.
- Managers see only direct reports' leave and reviews; employees can't open records.
- Clock in and out (one request each).
- Request leave, then the manager approves it (confirmed).
- Reviews aren't visible to employees.
- Documents: upload (over 4 MB blocked), open, remove.
- Policies are acknowledged explicitly.
- Offboarding creates no payroll or membership actions.

**Payroll:**
- Assign base pay and a grade (reason required).
- Create components and structures.
- Generate a preview (confirmed; a double click makes one; a 504 is reconciled).
- Approve or discard.
- Payroll officer can prepare; HR manager and org admin view only; recruiter has no access.
- An employee opens their own payslip; editing the URL to another person's is refused.
- Amounts are whole naira.
- In a CSV opened in a spreadsheet, a name starting with "=" stays text and negative numbers stay numbers.
- Every page shows the "no money moves" notice.

**Engagement:**
- Publish to a department and publicly; only public items appear on the company or HQ page.
- Send recognition (you can't pick yourself).
- Create, open and answer a survey; a second answer shows "already answered".
- Anonymous results stay hidden until 5 answers.
- Anonymous feedback shows no author to managers.
- RSVP and cancel.
- Update an initiative.
- Analytics figures match backend data; payroll metrics are visible only to payroll roles.
- Analytics CSV safety.

**Cross-module:**
- Switch organisation on each module: no data from the first remains.
- Sign out mid-load: nothing reappears.
- Starter plan: engagement shows "isn't enabled".
- Mock build: demo journeys work with demo notices; the API build never shows demo records.
- Desktop and mobile layouts on dashboards, tables and dialogs.

## 13. Readiness for Step 10

**Implementation-ready** once the Steps 7–9 verification is reviewed. Remaining pending routes: `/social` (Step 10), `/org/hq` and `/city-directory` (Step 11).
