# Step 7: Human resources and employee lifecycle (report)

**Date:** 2026-11-30 · **Status:** implemented; targeted checks only (owner verification pending) · **Scope:** `frontend/` only; no backend, database or shared-package changes; nothing committed.

## 1. Completed HR functionality (API mode; mock mode unchanged)

| Area | Where |
|---|---|
| Directory: search, department, location, employment type, status, sort; profile links (records managers) | `/org/people` |
| New hire: validated, Idempotency-Key, input kept on failure; creates an HR record only (no account or membership) | `/org/people` |
| Employee record: profile (name, title, department, location, reporting manager, employment type, start date, email, emergency contact, public-directory opt-in), changed fields only; attendance, leave, review; documents | `/org/people/[id]` |
| Lifecycle: onboarding and offboarding tasks (tick after confirmation), start offboarding (confirmed, last day), complete offboarding (confirmed) | record, `/org/hr/lifecycle` |
| Structure: department heads (selectable) and people counts from HR records; teams by department and location | `/org/structure`, `/org/hr/teams` |
| Documents: list, upload (type and size checked, configurable limit), open (link on click), remove (confirmed) | record, `/org/hr/documents` |
| Attendance: three-week overview and rates; explicit clock-in and clock-out | `/org/hr/attendance`, `/org/me` |
| Leave: approvals with confirmation (backend scopes managers to direct reports); employee requests with validation; balances from the backend | `/org/hr/leave`, `/org/me` |
| Performance: start a cycle (confirmed), edit stage, rating, goals, strengths and improvements (changed fields only) | `/org/hr/performance` |
| Policies: create, edit, archive (confirmed), plain-text content, explicit "I have read this" acknowledgement | `/org/hr/policies`, `/org/me` |
| Self-service: own record via `GET /me/employee`, attendance, leave balances, requests and history, onboarding tasks, policies | `/org/me` |

## 2. Integrated API operations

- **Employees:** `GET`/`POST /orgs/{orgId}/hr/employees`, `GET`/`PATCH …/employees/{id}`, `POST …/offboarding`, `…/offboarding/complete`, `PUT …/tasks/{taskId}`.
- **Documents:** `GET`/`POST …/employees/{id}/documents`, `GET`/`DELETE …/documents/{docId}`.
- **Leave:** `GET`/`POST …/hr/leave`, `POST …/leave/{id}/decision`.
- **Attendance:** `GET …/hr/attendance`, `POST …/clock-in`, `POST …/clock-out`.
- **Reviews:** `GET`/`POST …/hr/reviews`, `PATCH …/reviews/{id}`.
- **Policies:** `GET`/`POST …/hr/policies`, `PUT`/`DELETE …/policies/{id}`, `POST …/acknowledge`.
- **Self-service:** `GET /me/employee?orgId=`.
- **Wrapped but not used by a page:** `GET /orgs/{orgId}/structure`.

## 3. Supported workflows

- **HR manager and org admin:** directory, records, lifecycle, documents, attendance, leave, reviews, policies.
- **Manager:** leave approvals and reviews for direct reports. The backend scopes the data, so the frontend never widens it.
- **Employee:** directory (trimmed fields), self-service, policies.

## 4. Unsupported or deferred

- **Recruitment to HR:** there is no conversion operation, so a hired applicant is added through "Add new hire". Nothing is automatic and nothing is claimed to be synchronised.
- **Reviews for employees:** no employee-facing review endpoint, so employees don't see their reviews yet. Ratings and comments are visible to HR and reviewers only.
- **Missing endpoints:** attendance corrections, leave cancellation by the employee, configurable onboarding checklists and policy versions (only `updatedAt`).
- **Data the approver view lacks:** leave balances in the approver view (only the employee's own via `/me/employee`), and the leave calendar view.
- **HR dashboard:** no separate HR summary endpoint, so the org dashboard's backend counts (Step 5) and the per-page figures from complete lists are used.
- **Later steps:** compensation (the record's compensation tab stays demo-only) and payslips (Step 8); engagement (Step 9).

## 5. Files changed

- **Domain:** `src/api/hr.ts` (new), `src/api/index.ts`; `tests/hr.test.ts` (new).
- **Web:**
  - `src/lib/hr-source.ts` (new), `src/lib/api/runtime.ts`, `src/lib/config.ts`, `.env.example`, `src/lib/integration/registry.ts`;
  - `src/components/hr/{hr-state, api-employee-documents, api-self-service}.tsx` (new);
  - `src/app/org/{people/page, people/[employeeId]/page, me/page, structure/page}.tsx`;
  - `src/app/org/hr/{attendance, leave, lifecycle, performance, policies, teams, documents}/page.tsx`;
  - `tests/hr.test.tsx` (new), `tests/mock-org-pages.test.tsx` (HR pages, mock mode forced), `tests/auth.test.tsx` (route lists).
- **E2E:** `tests/api-auth.spec.ts` (`/org/people` now shows the backend directory; documented employee-list fixture).
- **Docs:** `FEATURE_INVENTORY.md`, `DECISIONS.md`, this report.

## 6. Targeted checks executed

| Check | Result |
|---|---|
| Domain typecheck · `tests/hr.test.ts` | ✓ · **9 passed** |
| Web typecheck · lint | ✓ · ✓ |
| Web `tests/hr.test.tsx` | **8 passed** |
| Web `tests/mock-org-pages.test.tsx` (mock mode forced; asserts no API calls) | **6 passed** |
| Web `auth`, `integration`, `components`, `organization` tests | **60 passed** |

**Not executed (owner):** full suites, builds, Playwright (the API spec was updated but not run), live checks.

## 7. Known limitations and confidentiality

- All HR writes are verified against mocked backends only.
- The backend trims directory rows and scopes manager data. The frontend relies on that and does not claim to enforce it. No proxy redaction was needed: the employee-only fields stay in the full-record responses that require `hr.records.manage`.
- Signed document links, evaluations and HR records are never stored in browser storage or in public or city payloads. Policy and assistant text is rendered as plain text.

## 8. Deferred verification (PowerShell, from `frontend\`)

```powershell
pnpm --filter @grooveli/frontend-domain typecheck; if ($?) { pnpm --filter @grooveli/frontend-domain lint }; if ($?) { pnpm --filter @grooveli/frontend-domain test }
pnpm --filter @grooveli/web typecheck; if ($?) { pnpm --filter @grooveli/web lint }; if ($?) { pnpm --filter @grooveli/web test }
pnpm --filter @grooveli/city typecheck; if ($?) { pnpm --filter @grooveli/city test }
Remove-Item Env:NEXT_PUBLIC_DATA_MODE, Env:VITE_DATA_MODE -ErrorAction SilentlyContinue   # mock builds and mock e2e must not inherit API mode
pnpm --filter @grooveli/web build; if ($?) { pnpm --filter @grooveli/city build }
pnpm --filter @grooveli/frontend-e2e test
pnpm --filter @grooveli/frontend-e2e build:api; if ($?) { pnpm --filter @grooveli/frontend-e2e test:api }
```

## 9. Manual browser scenarios (API mode)

1. **Employee creation and editing:** as an HR manager, add a new hire (double-click → one record) and check that no account or membership appears. Edit the title and reporting manager (one PATCH with only those fields).
2. **Recruitment to employee:** for a hired applicant, use "Add new hire" with their details. Nothing is created automatically.
3. **Structure and managers:** set a department head and a manager. A circular reporting line shows the backend's message.
4. **Self-service identity:** a member with an employee record sees their own record. A member without one sees the explanation, and editing `/org/people/<other id>` as an employee shows the access message.
5. **Attendance:** clock in (double-click → one request), then clock out. Clocking in twice shows the backend's message.
6. **Leave:** an employee requests leave (end before start is blocked). Their manager approves (confirm). The employee's balance and history refresh.
7. **Performance confidentiality:** a manager edits a direct report's review. The employee can't see it in Grooveli; another manager can't open it.
8. **Documents:** upload a PDF over 4 MB (blocked), a valid PDF, open it (new tab), then remove it (confirm).
9. **Policies:** publish a policy; the employee reads it and acknowledges it explicitly; the count rises; archive it (confirm).
10. **Switching:** switch organisation on `/org/people`; no employees from the first organisation remain.
11. **Roles and plan:** an employee can't open leave approvals or records; on a plan without HR, the pages show "isn't enabled".

## 10. Readiness for Step 8

**Ready.** Payroll can build on `useHrEmployees` (employee ids, departments, status), `useMyEmployment` (the backend also returns `payslips` references, not yet shown) and the same organisation-scoped, complete-list and once-only write patterns. The compensation tab is the place where Step 8 connects.
