# Step 8: Payroll and compensation (report)

**Date:** 2026-11-30 · **Status:** implemented; targeted checks only (owner verification pending) · **Scope:** `frontend/` only; no backend, database or shared-package changes; nothing committed.

## 1. Completed functionality (API mode; mock mode unchanged)

| Area | Where |
|---|---|
| Salary records: backend compensation per employee (grade, base, effective date, bank-on-file flag), employees without compensation flagged, latest approved preview totals; adjust or assign base pay with a required reason and an optional structure (confirmed) | `/org/payroll` |
| Pay components (allowance or deduction, fixed or percentage) and salary structures (grade, band, components): create, edit, assign components | `/org/payroll/structures` |
| Payroll run preview: any month, adjustments (bonus or deduction), confirmed generation, backend-calculated payslips and totals with warnings, approve (confirmed), discard draft (confirmed) | `/org/payroll/run` |
| History: drafts and approved previews with status and period filters, backend totals and payslips | `/org/payroll/history` |
| Payslip: backend payslip preview, earnings and deductions, printable and labelled "NOT AN OFFICIAL PAYSLIP" | `/org/payroll/payslips/[runId]/[employeeId]` |
| Reports: backend totals by period and department, date range, CSV export | `/org/payroll/reports` |
| Employee compensation tab (payroll roles only) | `/org/people/[id]` |
| Employee payslips (own approved previews) | `/org/me` |

## 2. Integrated API operations

- **Compensation:** `GET /orgs/{orgId}/payroll/compensation` (all pages), `PUT …/compensation/{employeeId}`.
- **Components and structures:** `GET`/`PUT …/components[/{id}]`, `GET`/`PUT …/structures[/{id}]`, `PUT …/structures/{id}/components`.
- **Previews:** `GET`/`POST …/previews`, `POST …/previews/{id}/approve`, `DELETE …/previews/{id}`, `GET …/previews/{id}/payslips/{employeeId}`.
- **Reports and self-service:** `GET …/payroll/reports`; payslip references via `GET /me/employee`.

## 3. Workflows

- **Payroll officer** (`payroll.view` and `payroll.prepare`): everything above.
- **Org admin and HR manager:** view payroll (`payroll.view`). They can't prepare previews, components or compensation changes (`payroll.prepare` belongs to the payroll officer).
- **Recruiters, managers and employees:** no payroll access. Employees see only their own approved payslip previews, which the backend checks against their membership's employee link.

## 4. Lifecycle and payment boundaries

The backend has only **draft → approved preview**, and every preview is `simulated: true`: no money moves and nothing is filed. The UI never says "paid", and the disclaimer on every payroll page states this. There are no bank transfers, payment gateways, bank files or statutory filings, and none were added.

## 5. Money and currency

- **Representation:** amounts are whole naira (integers) per month; component percentages are 0 to 100. The only documented currency is NGN.
- **Formatting:** `formatMoney` formats in the record's own currency. Another currency would be labelled, never converted, and amounts are never mixed across currencies.
- **Validation:** inputs are checked as whole, non-negative integers before sending.
- **Totals:** pay, tax and deduction calculations, and all totals, come from the backend. The only sum the browser makes is across the backend's report rows, using exact integer arithmetic; it shows "—" if any value isn't whole.

## 6. Unsupported or deferred

- **No delete endpoints:** components and structures can't be deleted or deactivated.
- **No preview endpoints:** for adding or removing individual employees from a preview (employees without compensation are left out by the backend), for payroll period records (periods are `YYYY-MM` values), for official payslip documents or downloads, or for bank details (the API reports only "on file").
- **Data the frontend can't get:** the latest approved preview's totals on the salary page come from the previews list, and there is no separate payroll dashboard endpoint. Compensation history shows base changes only.
- **Payments and statutory calculations:** out of scope.

## 7. Files changed

- **Domain:** `src/api/payroll.ts` (new), `src/api/hr.ts` (`payslips` references in `MyEmployment`), `src/api/index.ts`; `tests/payroll.test.ts` (new), `tests/hr.test.ts` (now expects payslip references).
- **Web:**
  - `src/lib/payroll-source.ts` (new), `src/lib/api/runtime.ts`, `src/lib/integration/registry.ts`;
  - `src/components/payroll/{payroll-notice.tsx, api-payroll-views.tsx (new)}`, `src/components/hr/api-self-service.tsx`;
  - `src/app/org/payroll/{page, run/page, structures/page, history/page, reports/page, payslips/[runId]/[employeeId]/page}.tsx`, `src/app/org/people/[employeeId]/page.tsx`;
  - `tests/payroll.test.tsx` (new), `tests/mock-org-pages.test.tsx` (payroll pages);
  - `tests/{auth, integration, api-mode}.test.tsx`: payroll is now integrated, and the pending-state examples use engagement (Step 9).
- **Docs:** `FEATURE_INVENTORY.md`, `DECISIONS.md`, this report.

## 8. Targeted checks executed

| Check | Result |
|---|---|
| Domain typecheck · `tests/payroll.test.ts` + `tests/hr.test.ts` | ✓ · **16 passed** |
| Web typecheck · lint | ✓ · ✓ |
| Web `tests/payroll.test.tsx` | **5 passed** |
| Web `tests/mock-org-pages.test.tsx` (mock mode forced, no API calls) | **7 passed** |
| Web `hr`, `auth`, `integration`, `components`, `api-mode` tests | **63 passed** |

Covered:
- integer precision and refusal to sum non-whole amounts; currency labelling;
- validations;
- previews keep the backend's totals and are always simulated;
- idempotent creation, a 409 for an already-approved period, and no retries;
- compensation request body; PUT upserts;
- an employee is refused another person's payslip and sees their own;
- confirmation before generating a preview; a double click sends one request; a 504 is reconciled by reading the period;
- no browser-summed totals in API mode; an error is never shown as ₦0; an honest empty compensation state;
- the mock payroll journey keeps its demo summary and disclaimer.

**Not executed (owner):** full suites, builds, Playwright, live checks.

## 9. Financial confidentiality

- **Isolation:** payroll queries are keyed by user and organisation, cleared on switch or sign-out, and previews from another organisation are dropped.
- **Storage:** nothing financial is stored in the browser or put into public or city payloads.
- **Compensation tab:** shown only to `payroll.view` roles; HR access alone isn't enough.
- **Authorisation:** the backend decides employee payslip access, and the frontend never fetches organisation-wide payroll for an employee.
- **Proxy:** no redaction was needed; the employee directory carries no pay fields.

## 10. Deferred verification (PowerShell, from `frontend\`)

```powershell
Remove-Item Env:NEXT_PUBLIC_DATA_MODE, Env:VITE_DATA_MODE -ErrorAction SilentlyContinue
pnpm --filter @grooveli/frontend-domain typecheck; if ($?) { pnpm --filter @grooveli/frontend-domain lint }; if ($?) { pnpm --filter @grooveli/frontend-domain test }
pnpm --filter @grooveli/web typecheck; if ($?) { pnpm --filter @grooveli/web lint }; if ($?) { pnpm --filter @grooveli/web test }
pnpm --filter @grooveli/city typecheck; if ($?) { pnpm --filter @grooveli/city test }
# Builds and browser suites are planned after Step 9:
pnpm --filter @grooveli/web build; if ($?) { pnpm --filter @grooveli/city build }
pnpm --filter @grooveli/frontend-e2e test
pnpm --filter @grooveli/frontend-e2e build:api; if ($?) { pnpm --filter @grooveli/frontend-e2e test:api }
```

## 11. Manual browser scenarios (API mode)

1. **Components:** as a payroll officer, add a fixed allowance and a percentage deduction (101% is blocked), then edit one.
2. **Structures:** create a grade with a band (maximum below minimum is blocked) and tick its components.
3. **Assignment:** assign base pay and a grade to an employee without compensation (reason required, confirmed). The compensation tab shows it, and earlier previews keep their figures.
4. **Period and preview:** choose a month, add a bonus, then generate (confirm). Review the backend payslips and warnings.
5. **Duplicates:** double-click generate (one draft). Try another preview for an already-approved period: the backend's message is shown.
6. **History:** filter by status and period; approved previews show backend totals and are never labelled "paid".
7. **Employee payslip:** after approval, the employee opens it from My workplace and prints it (the "not official" label is shown).
8. **Unauthorised:** the employee edits the URL to another employee's id and gets the refusal; a draft preview's payslip isn't visible to employees.
9. **Roles:** the payroll officer can prepare; HR manager and org admin can view only; a recruiter has no payroll navigation, gets the access message on direct URLs, and has no compensation tab.
10. **Plan:** on a plan without payroll, pages show "isn't enabled".
11. **Switching:** switch organisation on `/org/payroll/history`; no runs from the first organisation remain.
12. **Mock mode:** the demo payroll officer journey (period picker, simulated preview, approve) works with the demo disclaimer.

## 12. Readiness for Step 9

**Ready.** Engagement can reuse the same focused source-hook pattern and organisation-scoped keys. `/org/engagement` and `/org/analytics` are the remaining pending routes.
