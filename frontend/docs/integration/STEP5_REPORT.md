# Step 5: Organisation management and employer workspace (report)

**Date:** 2026-11-30 · **Status:** implemented; targeted checks only (owner-run verification pending) · **Scope:** `frontend/` only; no backend, database or shared-package changes; nothing committed.

## Implemented (API mode; mock mode unchanged)

| Area | Where | Operations |
|---|---|---|
| Organisation onboarding (all existing wizard fields), backend validation rules, duplicate prevention, uncertain-outcome reconciliation, explicit workspace entry | `/onboarding/organization` | `POST /orgs`, session re-read, `PUT /auth/session/active-organization` |
| Workspace home: identity, open vacancies / pending leave / reviews due, setup checklist, structure and plan, notifications | `/org` | `GET /orgs/{id}`, `/dashboard`, `/workspace` |
| Profile and settings incl. branding (initials, colour), district, size | `/org/settings` | `PATCH /orgs/{id}/profile` (changed fields only) |
| Departments and locations: add, edit, remove (with confirmation) | `/org/structure` | `POST`/`PATCH`/`DELETE …/departments`, `…/locations` |
| Members: search, status filter, paging, roles, suspend/reactivate (confirmed) | `/org/members` | `GET …/members`, `PUT …/roles`, `PUT …/status` |
| Invitations: create, list, revoke (confirmed), accept | `/org/members`, `/invitations/accept` | `POST`/`DELETE …/invitations`, `POST /invitations/{token}/accept` |
| Plan and modules; plan switch (org-admin, confirmed); module gate from the backend subscription | `/org/subscription`, `OrgGate` | `GET`/`PUT …/subscription` |
| Role-aware gate and shell (organisation name, roles from the session); permissions page from session roles | org layout, `/org/permissions` | session |

Decisions D89–D90. `/org/hq` is now explicitly pending (Step 11) instead of falling under organisation management.

## Unsupported or deferred

- **Invitations:** no resend endpoint (revoke, then invite again), and no email-delivery status, so delivery is never claimed.
- **Branding:** no logo or image upload endpoint; branding is initials and colour.
- **Billing:** no pricing, invoices or payment methods. Other plans' module bundles aren't exposed, so they are shown only for the current plan. Tier module configuration is platform-only.
- **HR data (Step 7):** department heads, people counts and the org chart (`GET …/structure`).
- **Recruitment, HR, payroll and engagement modules (Steps 6–9):** the dashboard shows only the backend's counts.
- **Workflows editing:** the `PATCH …/workspace` contract is wrapped but no page edits workflows yet.

## Files changed

- **Domain:** `src/api/organization.ts` (new), `src/api/index.ts`; `tests/organization.test.ts` (new).
- **Web:**
  - `src/lib/org-source.ts` (new);
  - `src/lib/api/runtime.ts`;
  - `src/lib/integration/registry.ts`;
  - `src/components/shell/org-guard.tsx`;
  - `src/components/org/api-org-overview.tsx` (new);
  - `src/components/auth/{account-views,auth-forms}.tsx` (`onAuthenticated` option);
  - `src/app/org/{layout,members/page,settings/page,structure/page,subscription/page,permissions/page}.tsx`;
  - `src/app/onboarding/organization/page.tsx`;
  - `src/app/(public)/invitations/accept/page.tsx` (new);
  - `tests/organization.test.tsx` (new), `tests/auth.test.tsx` (pending and integrated route lists).
- **Docs:** `FEATURE_INVENTORY.md`, `DECISIONS.md`, this report.

## Checks executed (targeted only)

| Check | Result |
|---|---|
| Domain typecheck · `tests/organization.test.ts` | ✓ · **6 passed** |
| Web typecheck · lint | ✓ · ✓ |
| Web `tests/organization.test.tsx`, `auth.test.tsx`, `integration.test.tsx` | **52 passed** (9 new) |

Covered:
- duplicate-free creation with an idempotency key, uncertain-outcome reconciliation, and validation;
- member search, confirmed suspension, and a session re-read after member changes;
- a single invite that keeps the email on a 409 and never claims delivery;
- a settings patch with changed fields only, and website validation;
- no auto-selection, permission and module gates, and rejection of mismatched-organisation data;
- invitation token removal and backend-confirmed acceptance.

**Not executed (deferred to the owner):** full suites, builds, Playwright, live checks.

## Deferred verification (owner)

```bash
cd frontend
pnpm --filter @grooveli/frontend-domain typecheck && pnpm --filter @grooveli/frontend-domain lint && pnpm --filter @grooveli/frontend-domain test
pnpm --filter @grooveli/web typecheck && pnpm --filter @grooveli/web lint && pnpm --filter @grooveli/web test
pnpm --filter @grooveli/city typecheck && pnpm --filter @grooveli/city test
pnpm --filter @grooveli/web build && pnpm --filter @grooveli/city build
pnpm --filter @grooveli/frontend-e2e test                 # mock-mode journeys
pnpm --filter @grooveli/frontend-e2e build:api && pnpm --filter @grooveli/frontend-e2e test:api   # API mode, mocked backend
```

## Manual browser scenarios (API mode)

1. **New organisation:** sign up as an organisation, complete the wizard, then double-click "Create". Expect one organisation, the done screen, and "Open the organisation workspace" switching to it.
2. **Multiple memberships:** sign in, choose an organisation, switch to the other one, and confirm no data from the first appears (members, structure, plan).
3. **Members:** invite an email twice (second → "already pending", email kept), revoke, change a role, suspend (confirm), and try demoting the last admin (backend message shown).
4. **Invitation link:** open the email link signed out. The address bar loses the token; sign in or create an account on the page, accept, then "Open the workspace".
5. **Settings:** an invalid website disables Save; change the tagline only (one PATCH with the tagline). Structure: add, edit and remove a department (removing one with people → backend message).
6. **Restricted access:** as an `employee` member, `/org/members` shows the access message. On a plan without a module, a module page shows "isn't enabled".
7. **Removed membership:** remove the member in another session, then reload `/org`. The access error appears and the session is re-read.

## Known limitations and security notes

- All writes are verified against mocked backends only. Frontend role checks are a usability aid; every request is authorised by the backend, and the organisation id always comes from the session.
- No private organisation data is persisted in browser storage, and invitation tokens are never stored. Public company data (`/companies`) stays on public query keys.

## Readiness for Step 6

**Ready.** Recruitment can build on `useOrgSource` (active organisation, roles, workspace departments), `OrgGate` (permission and module gates from the backend subscription) and the organisation-scoped query keys.
