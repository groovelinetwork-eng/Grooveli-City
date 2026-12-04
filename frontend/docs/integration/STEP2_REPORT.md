# Step 2: Authentication and session integration (report)

**Date:** 2026-11-29
**Status:** implemented, awaiting review. Step 3 has not started.
**Scope:** `frontend/` only. No backend, schema, migration, seed or shared-package changes. Nothing committed.

How verified each item is:

| Mark | Meaning |
|---|---|
| ✅ live | Exercised against the real backend through the local production proxy |
| 🧪 local | Automated tests with a faked backend (unit or browser) |
| ⚠️ unverified | Implemented, but not yet exercised |

## 1. Summary

API mode now has working authentication end to end:
- **Sign-in and session:** real sign-in through the same-origin proxy, session confirmation, and restoration across refresh and tabs.
- **Sign-out and expiry:** verified sign-out, and an expired-session state when a signed-in session ends.
- **Account:** registration, password recovery and reset, password change, email verification and resend.
- **Access:** protected routes; organisation selection and switching; role-aware navigation and page gates from backend roles.
- **Shell and city:** an authenticated shell with real identity and nothing invented; the city shows the signed-in visitor from the session.

Mock mode (demo personas) is unchanged and kept separate.

## 2. Operations integrated

| Operation | UI | Status |
|---|---|---|
| `POST /auth/login` + `GET /auth/session` | `/login` | ✅ live (2 accounts) |
| `GET /auth/session` (restoration, expiry, routing) | everywhere | ✅ live |
| `POST /auth/logout` | account menu, `/account`, `/select-organization` | ✅ live (2 accounts, server-confirmed) |
| `GET /city/me` | city identity chip | ✅ live (under the web origin) |
| `GET /orgs/{orgId}` (organisation names) | picker, menus | ✅ live |
| `PUT /auth/session/active-organization` | `/select-organization`, header switcher | 🧪 local; live switching was not authorised |
| `POST /auth/signup` | `/signup` | 🧪 local; creating accounts was not authorised |
| `POST /auth/password/forgot` | `/forgot-password` | 🧪 local; emails not authorised |
| `POST /auth/password/reset` | `/reset-password?token=` | 🧪 local |
| `POST /auth/password/change` | `/account` | 🧪 local |
| `POST /auth/email/verify` | `/verify-email?token=` | 🧪 local |
| `POST /auth/email/resend` | `/app`, `/account` | 🧪 local |
| `POST /invitations/{token}/accept` | — | Not in Step 2 (organisation management, Step 5) |

## 3. Architecture

See ARCHITECTURE §12 and decisions D70–D78. Summary:
- **Domain** (`@grooveli/frontend-domain/api`):
  - `createAuthService`, with readiness, the `auth` timeout profile, confirmation through `GET /auth/session`, and outcome-unknown recovery;
  - `access.ts` (roles and permissions from the active membership, route decisions, safe return paths);
  - `session-epoch.ts`;
  - `auth-channel.ts` (same-origin cross-tab signal);
  - `cityMeQuery` and `adaptCityMe`.
- **Web:**
  - `ApiAuthProvider` / `useAuth` and the mutation hooks (`lib/auth/api-auth.tsx`);
  - `AuthBoundary` and `RouteAccessGate`;
  - forms, the organisation picker, the homes and the account page (`components/auth/*`);
  - `PasswordField` (show/hide);
  - middleware with a cookie-absence check (no network call).
- **City:** `useCityIdentity`, from `GET /city/me` in API mode; `CityQueryProvider` now sits inside `App`.

Credentials and session state are never stored in Zustand or browser storage. The session lives only in the httpOnly cookie and the in-memory query cache.

## 4. Login and session restoration

**Login flow:** validation → `ensureReady()` → one `POST /auth/login` → `GET /auth/session` must be authenticated → cache reconcile → cross-tab event → navigate (`postLoginPath`).
- **Repeat submissions:** blocked while the request is pending.
- **Errors:**
  - 401 → "Incorrect email or password.";
  - 429 → lockout message;
  - 403 → suspension;
  - 400 → field errors;
  - a 200 without a kept cookie → "this browser did not keep the session".
- **Uncertain outcome:** a timeout or connection reset is followed by at most 2 session reads, never a second login.

**Restoration:** on refresh, in a new tab or on direct navigation, `AuthBoundary` shows only a loading state until `GET /auth/session` answers. The session is then:

| Answer | Result |
|---|---|
| Signed in | Private content renders |
| 401 | Redirect to sign-in with a safe `next` |
| 401 after being signed in during this visit | "Session ended" state |
| Network error, timeout or 5xx | "We can't confirm your session" with Retry; no redirect, nothing signed out |

**Re-checks:** on focus, after any 401 from a private request, and on cross-tab events. There's no polling.

**Back/forward cache:** a page restored from memory reloads, so stale in-memory data can't reappear.

## 5. Logout

1. Advance the epoch and cancel private queries.
2. `POST /auth/logout`, then a session check (401 means confirmed).
3. Local private caches are always cleared.
4. Navigate to `/login?signedOut=1`, or to `=unconfirmed` with a clear warning when the server didn't confirm.

**Live:** for both accounts the session then returned 401 and the cookie was removed from the browser. Back navigation can't show private data (🧪 mocked journey; candidate history ✅ live up to the Back check, see §12).

## 6. Registration and account security

**Registration** (`candidate` or `organization` only):
- Roles can never be chosen.
- Rules: name 1–80 characters, valid email, password 10–128 characters, confirmation, and terms.
- Duplicate signups get the backend's neutral 409 message.
- After signup, the user goes to `/onboarding/candidate` or `/onboarding/organization`. Those pages are signed-in and show "coming to live mode" until Steps 3 and 5.

**Recovery, reset, change and verification:**
- **Emailed tokens:** read once and removed from the address bar and history. Verification needs a click, so link scanners can't consume the token.
- **Messages:** neutral, and they never claim delivery.
- **Reset:** revokes all sessions, so local data is cleared and the user signs in again.
- **Change:** revokes the other sessions; this one stays.
- **Errors:** an invalid or expired token, or a wrong current password, is mapped to its field.

## 7. Role-aware access

**Roles and permissions:** taken from the active membership's `roles` (from the backend), using the role → permission matrix that mirrors `backend/api/src/auth/permissions.ts`.
- Multi-role users get the union of their roles' permissions; multi-org users get only the active organisation's roles.
- Nothing is derived from emails, IDs or personas.

**Gating:**
- Navigation and `RouteAccessGate` read the same `ORG_NAV_SPECS`.
- A forbidden route shows "You don't have access" inside the shell, with the navigation still visible.
- **Plan modules** aren't in the session, so they're left to the backend (`MODULE_NOT_IN_PLAN` → the integration state).

**Platform admins:** not identifiable from the session (D78). They land on the personal home like a member-less user.

## 8. Organisation context

**Destination after sign-in:**

| Session | Destination |
|---|---|
| No memberships | `/app` |
| Memberships, none active (normal after login) | `/select-organization` |
| Active organisation | `/org` |

Nothing is auto-selected, even with one membership.

**Switching** (picker or header switcher):
1. Check that the organisation is among the session's memberships.
2. Readiness check.
3. `PUT /auth/session/active-organization`.
4. Confirm with `GET /auth/session`, and check the active ID matches.
5. Advance the epoch and remove other organisations' cached data.
6. Notify other tabs, then navigate.

A 403 re-checks the session.

**Live:** the multi-membership account landed on selection with `activeOrganizationId: null`, and the page listed exactly its memberships. `/org/people` routed back to selection. Switching itself is 🧪 local only.

## 9. Web ↔ city

- **Same origin** (production `/city`, dev `:3000/city`): the city reads `GET /city/me` through the same proxy and cookie, and shows the name, level and avatar. ✅ live: "Signed in as …" after a web login.
- **Mock data ignored:** in API mode `?avatar=` and the demo bridge are ignored.
- **Guests:** they get a sign-in link to `/login?next=/city/…`; after login the user returns there with a full page load (🧪).
- **Refresh:** identity re-checks on focus and on same-origin auth events.
- **Static scene:** never waits on the session. 🧪 The scene renders while the session check is pending or failing.
- **Standalone `:3001`:** cookies are shared across ports on `localhost`, so identity works through the Vite proxy. Cross-tab events don't reach it, because `BroadcastChannel` is per-origin.

## 10. Cache isolation

All 🧪 tested:
- **Cache keys:** mock, API, user, organisation and session scopes stay apart in every key.
- **User A → user B:** A's private and session-scoped data are removed; public data stays.
- **Organisation A → B:** A's organisation data is removed.
- **Late responses:** a response started under an old session or organisation arrives after the change and is discarded (epoch guard).
- **Expiry:** a 401 from a private request → session re-check → "expired" → private data removed.
- **Leftover demo cookie in API mode:** ignored by both the middleware and the boundary.
- **Storage:** nothing sensitive is persisted to browser storage.

## 11. Mock-mode regression

The 7 existing journeys (8 executions) are covered in §15: demo login, persona selection, the role experiences, candidate and organisation journeys, web → city and city interactions. The demo paths are unchanged; API-only code runs only when `dataMode === 'api'`.

## 12. Live verification

Through the local production build (`next start`, `NEXT_PUBLIC_DATA_MODE=api`) with `API_PROXY_TARGET` set to the deployed backend.

**Live login submissions: 2 in total**, one per account (candidate, and the multi-membership organisation admin). No retries.

| Check | Candidate | Member (2 organisations) |
|---|---|---|
| Signed-out visit to `/app` → `/login?next=%2Fapp` (middleware) | ✅ | — |
| Real login through the proxy; session confirmed | ✅ | ✅ |
| Cookie bound to the frontend host; `HttpOnly`; `SameSite=Lax` | ✅ | — |
| Session email matches the account; memberships | ✅ (none) | ✅ (>1; active `null`) |
| Refresh and new-tab restoration | ✅ | — |
| Organisation area | ✅ "for organisation members" | ✅ routed back to selection |
| City identity (`/city/me`) | ✅ | — |
| Logout: server-confirmed, session 401, cookie removed | ✅ | ✅ |
| Back after logout | ⚠️ see note | — |

**Back after logout:** the original assertion went Back to a *public* page (the city), which is correct behaviour; the test step was wrong. It now creates a private history entry first. The corrected version passed in the mocked browser journey, but wasn't re-run live, to avoid a third login.

**Not run live, by instruction:** organisation switching, signup, password changes, recovery and verification emails.

**Safety of the live run:**
- Credentials stayed in the git-ignored verification file, passed as environment variables only.
- Output was scrubbed, and no traces, screenshots or video were recorded.
- A scan of `test-results/` and `playwright-report/` found 0 passwords and 0 test emails.

## 13. Automated tests

See §15 for the final counts. New tests:
- **Domain:** `tests/auth.test.ts` (25): login, signup, logout, switching, password and email operations, the access model, open-redirect prevention, cache isolation, epoch, city identity.
- **Web:** `tests/auth.test.tsx` (31):
  - login (validation, success and routing, duplicate submit, 401/429/403, outcome unknown, visibility toggle, already signed in), signup;
  - the boundary (redirect, demo cookie, network failure, restoration, expiry, 401 re-check, organisation context);
  - organisation picker (success and failure), logout (confirmed and unconfirmed);
  - forgot, reset (token stripping, expired, missing), change, verify, the home page;
  - registry, route access, middleware.
- **City:** `tests/auth-identity.test.tsx` (4).
- **Browser, mocked API mode:** `e2e/tests/api-auth.spec.ts`, 6 journeys (7 executions with mobile).
- **Browser, live API mode:** `e2e/tests/api-auth.live.spec.ts` (§12).

## 14. Browser and visual verification

Done:
- **Mocked API-mode journeys** on the production API build, desktop and Pixel 7: login layout, keyboard sign-in, error feedback, password toggle, organisation selection, role-aware navigation, forbidden page, header switch, logout, history, city identity, and mobile without horizontal scrolling.
- **Screenshots** of the auth screens (desktop and mobile) were inspected; see §15.

Not done:
- Screen-reader testing.
- Cross-browser runs (Chromium only).

## 15. Final results

| Check | Result |
|---|---|
| Domain | typecheck ✓ · lint (tsc) ✓ · **122 tests passed** (+5 opt-in live smoke tests skipped) |
| Web | typecheck ✓ · lint ✓ · **85 tests passed** |
| City | typecheck ✓ · lint ✓ · **138 tests passed** |
| `api:check` | Up to date (205 operations) |
| City build (mock) | ✓; private-data bundle check ✓; main chunk 261.5 kB (81.1 kB gzip), up from 244.3 kB for the session identity code |
| Web build (mock) | ✓, 73 pages |
| Web and city builds (API mode, `.next-api` / `dist-api`) | ✓ |
| E2E mock mode (existing journeys; 8 executions) | **7 passed · 0 failed · 1 skipped** (J7 on desktop, by design) |
| E2E API mode, mocked backend (7 executions) | **7 passed** |
| E2E API mode, live | Every functional check passed for both accounts. Two bookkeeping assertions were corrected: candidate Back navigation (see §12) and the login counter. 2 live logins. |
| Production mode | `/dev/integration` → 404; `/login` → 200 |
| Screenshots inspected | Desktop: sign-in, sign-in error, organisation selection, organisation home, forbidden page, account, personal home. Mobile: sign-in, sign-up. |

During this run, lint caught three generated build folders that weren't yet in the ESLint ignore lists. `web/public/city` was missed in the Step 1 closeout; `.next-api` and `dist-api` are new. All are now ignored, and lint is clean.

## 16. Production requirements

- **Vercel environment:** `NEXT_PUBLIC_DATA_MODE=api`, `VITE_DATA_MODE=api` and server-side `API_PROXY_TARGET` (DEPLOYMENT.md). For the current public mock site, set both modes to `mock`.
- **Preview smoke test:** see DEPLOYMENT.md. Login on Vercel is ⚠️ unverified; local proxy success does not prove Vercel compatibility (function duration, cookie handling at the edge).
- **Existing constraints:** the 60 s function duration, the shared upstream IP for the login rate limit, and the ~4.5 MB request-body limit.

## 17. Known limitations

| Limitation | Impact | Owner |
|---|---|---|
| The session doesn't expose platform-admin status or account type (D78) | No platform-admin area; organisation accounts without an organisation land on the personal home | Backend: add `platformRole` and `accountType` to `Session` |
| The session doesn't expose plan modules | Navigation can't pre-lock plan-restricted modules; pages show the backend's `MODULE_NOT_IN_PLAN` | Backend (optional) or Step 5 (`GET /orgs/{orgId}/subscription`, admins only) |
| Login 401 is described but missing from the documented responses | None (handled) | Backend docs |
| Shared password for all test logins (BCR-07) | Security risk on the public deployment | Backend |
| All proxied users share one IP for the login rate limit | Possible lockouts at scale | Backend decision before production |
| Email delivery can't be verified from the frontend | Copy never claims delivery | Backend / mail provider |
| `BroadcastChannel` doesn't reach a standalone city dev server | Focus re-check still applies | Dev-only |

## 18. Remaining work

- Invitation acceptance (Step 5).
- Onboarding flows (Steps 3 and 5).
- Live verification of organisation switching, registration and recovery, when authorised.
- Vercel preview smoke test.
- Business modules (Steps 3–11).

## 19. Readiness for Step 3

**Ready.** Candidate features can build on:
- `useAuth()`;
- user-scoped query keys with the epoch guard;
- `AuthBoundary`;
- the authenticated shell.

The personal home already shows the identity and onboarding prompts that Step 3 will connect.
