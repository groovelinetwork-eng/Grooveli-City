# Assignment 08D: authentication hardening and email verification UX

Frontend-only corrections approved from the 08C audit. Nothing here changes the backend, the API contract, the database or the email link format. **Real email delivery is not tested here and is not marked as passed** (see "Owner-run acceptance").

- Branch: `Frontend-elsuraj`. Baseline: `e5e82205bb3481022121adbd4eccb469ebfe2b80`.
- Approved findings: FE-01, FE-02, FE-03, FE-04, FE-05, FE-06, FE-07, FE-08, FE-11.

## Acceptance matrix

| Finding | Status | Summary |
|---|---|---|
| FE-07: token lost under Strict Mode | **Fixed and verified** | Reproduced first: both new Strict Mode tests failed and showed the "link is incomplete" screens. Fixed with a ref-held capture. |
| FE-08: reset error from message text | **Fixed and verified** | Reset now reads the structured `VALIDATION_FAILED` + `fields.token`, not the English message. |
| FE-06: inconsistent `emailVerified` handling | **Fixed and verified** | One helper with three states: verified, unverified, unknown. |
| FE-01: delivery claim ("We sent a link") | **Fixed and verified** | Copy now distinguishes "request accepted" from "delivery not confirmed". |
| FE-02: no guidance after signup | **Fixed and verified** | Shared notice on both onboarding screens, the dashboard and account security. |
| FE-03: uncertain signup accepts another session | **Fixed and verified** | Domain compares the normalised emails. The signup page is account-aware when already signed in. |
| FE-05: verification result and identity | **Fixed and verified** | Neutral success wording. The tab's own session is re-read and shown; no account is switched or named. |
| FE-04: verification not synced across tabs | **Fixed and verified** | New advisory `email-verified` channel event; receivers re-read the session from the backend. |
| FE-11 + resend recovery | **Fixed and verified** | Single flight, cooldown, 429 with Retry-After, uncertain outcomes; the action is not hidden permanently. |
| Real inbox delivery | **Blocked by backend dependency** | SMTP and `APP_URL` configuration belong to the backend (08C BE-01, BE-02). |

"Verified" means automated tests against fixtures. The owner should still review the copy and layout visually, including at 320 px and with a screen reader.

## Changes

### Domain (`frontend/domain`)
- `src/api/auth.ts`
  - `normalizeEmail()` uses the backend's rule (trim + lower case).
  - New `SignupIdentityMismatchError`, a subclass of `ApiError`.
  - `signup` passes the submitted email to `establish`. The confirmed session is accepted only if its email matches. This applies both to the uncertain-outcome path and to the normal path.
  - On a mismatch the frontend does not log out, does not send the signup again, and puts no identity in the message.
- `src/api/auth-channel.ts`
  - New `email-verified` event type.
  - `subscribe(listener, { advisory: true })`: this event is delivered **only** to listeners that opt in.
  - The city's listener doesn't opt in, so the city is unaffected and **was not modified**. The city shows no verification state.

### Web (`frontend/web`)
- `src/lib/auth/one-time-token.ts` (new): `useOneTimeToken`, `takeTokenFromUrl`.
  - The token is captured once into a ref, so it survives Strict Mode's effect replay.
  - Only `token` is removed from the URL. Other parameters and the `#fragment` are kept.
  - It is never stored, logged or put back into a URL.
- `src/lib/auth/verification.ts` (new): `emailVerificationState()`, `isUnusableLinkError()`, `VERIFICATION_LINK_LIFETIME`, `RESEND_COOLDOWN_MS`.
- `src/lib/auth/messages.ts`: rate-limit wording by context (resend, verify), plus `waitText()`. An exact wait is shown only when the backend sends `Retry-After`. The login wording is unchanged.
- `src/lib/auth/api-auth.tsx`:
  - New `syncSession()`: refetches the session without cancelling a check already in flight.
  - The provider subscribes with `advisory: true`. On `email-verified` it refetches only when this tab shows a confirmed sign-in, has no sign-out intent and has no logout pending. It never purges caches and never clears intent.
  - `useVerifyEmail` broadcasts `email-verified`, then awaits `syncSession()`.
- `src/components/auth/email-verification.tsx` (new):
  - `ResendVerificationButton`, moved from `auth-forms.tsx` and rewritten.
  - `EmailVerificationNotice` (onboarding and dashboard).
  - `EmailVerificationStatus` (account security).
- `src/components/auth/auth-forms.tsx`: signup (account-aware view, mismatch recovery, wording), reset (structured errors), and verify (rewritten result and failure states).
- `src/components/auth/account-views.tsx`: uses the shared notice, status and helper.
- `src/app/onboarding/candidate/page.tsx`, `src/app/onboarding/organization/page.tsx`: the notice is added above the existing content. It is not a gate.

### Browser harness (`frontend/e2e`)
- `tests/api-auth-verification.spec.ts` (new).
- `playwright.api.config.ts`: the new spec is added to the mocked API `testMatch` list.

## Before and after

| Area | Before | After |
|---|---|---|
| Token links in `next dev` | Strict Mode replay read the already-cleared URL, so the page showed "link is incomplete" | Token kept in memory across replay. The URL is cleaned, and other parameters and the fragment are preserved. |
| Reset link errors | Recovery button shown when `message.includes('Request a new one')` | Shown when `category === 'validation' && fields.token`. Password errors stay as field errors. |
| `emailVerified` undefined | Home page: no prompt. Account page: "Not verified". | Both pages: "unknown", never shown as unverified. |
| Dashboard wording | "We sent a link to {email}." | "Open the verification link Grooveli emails to {email}… Delivery can't be confirmed from here." |
| After signup | Onboarding had no guidance | Notice with the address, inbox and spam guidance, the 24-hour expiry, and the resend button |
| Uncertain signup | Any signed-in session was accepted as the new account | Only a session with a matching email is accepted. Otherwise the outcome is unresolved, with sign-out and sign-in guidance. |
| Signed-in visitor on `/signup` | Form shown; submitting would replace the identity | "You're already signed in as …" with Continue and Sign out |
| Verify success | "Thanks, your email address is confirmed." | "The email address it was sent to is now confirmed," followed by the tab's own refreshed state (verified, still unverified, signed out, unavailable) |
| Verify link error | One generic error | No claim about *why*: "invalid or expired … or already used". The recovery depends on whether the visitor is signed in. |
| Verify network loss | Generic network error | "Your email may already be verified", a session check, and an explicit "Try confirming again". Nothing is retried automatically. |
| Other tabs | Stayed "Not verified" until focus or a reload | Re-read the session once on `email-verified` |
| Resend | Hidden for good after the first success; generic 429 | 60-second UX pause, then "Send another verification email". 429 uses `Retry-After` when sent. A network loss is reported as uncertain. |

## Tests added

- **Domain** (`domain/tests/auth.test.ts`): 25 → 32 tests.
  - Uncertain signup with a matching normalised email.
  - Uncertain signup with a mismatched account: unresolved, no logout, one POST, no identity in the message.
  - A completed signup with a mismatched session.
  - Uncertain signup with no session.
  - `normalizeEmail`.
  - Structured token errors and `Retry-After`.
  - Advisory channel delivery: opt-in only, no identity.
  - One existing fixture was corrected: its session email now equals the submitted email, which the new rule requires.
- **Web** (`web/tests/auth-verification.test.tsx`, new): 38 tests.
  - Strict Mode for verify and reset.
  - Fragment and parameter preservation.
  - No request on load; no storage writes.
  - Missing token, for both verify and reset.
  - Structured reset errors (any wording, already used), password field error, helper truth table.
  - Three-state helper; account security verified and unknown; home page unknown and unverified.
  - Notice wording; candidate and organisation onboarding notices; no notice when verified; signup wording.
  - Resend: single flight and cooldown recovery; 429 with and without `Retry-After`; 500; network uncertainty.
  - Verify: signed out; signed in and refreshed; unrelated account; two link-error variants; uncertain outcome; rate limit.
  - Signup: already signed in; uncertain mismatch; uncertain match.
  - Cross-tab: signed-in sync (one request, private cache kept); signed-out tab ignores the event; tab in logout ignores it; broadcast contains no token or identity.
- **Web** (`web/tests/auth-verification-mock.test.tsx`, new): 2 tests. In mock mode the verify and reset pages show the demo notice and make no fetch; the notice and status components render nothing.
- **Web** (`web/tests/auth.test.tsx`): 3 assertions updated for the new wording. The test count is unchanged at 44.
- **Browser** (`e2e/tests/api-auth-verification.spec.ts`, new): 6 journeys.
  1. Candidate: signup → notice → link (token stripped, `utm` kept, no POST before confirm) → verified → `/account` "Verified" → notice gone → reused link refused.
  2. Organisation: signup → notice with wizard → resend accepted, button paused, newer link issued.
  3. Recovery: neutral forgot → unusable reset link → valid reset → sign-in with the new password.
  4. Cross-tab: verifying in tab B updates tab A with exactly one session read.
  5. Race: an `email-verified` event during a held logout is ignored (no session read) and the tab ends signed out.
  6. Race: if the session silently changes to another account, the result and the other tab show only that account and never the original address.

## Commands executed

All PowerShell, run from `frontend/<package>`. Data-mode variables were set explicitly every time. Mock mode was used for unit tests; the e2e harness's build script sets API mode itself.

```powershell
$env:NEXT_PUBLIC_DATA_MODE='mock'; $env:VITE_DATA_MODE='mock'; Remove-Item Env:API_PROXY_TARGET -ErrorAction SilentlyContinue
# web: reproduction before the fix
pnpm exec vitest run tests/auth-verification.test.tsx            # 2 failed / 2 (FE-07 reproduced)
# domain
pnpm exec vitest run tests/auth.test.ts                           # 32 passed
pnpm exec tsc --noEmit -p tsconfig.json                           # exit 0 (this package's "lint" script is the same tsc)
# web
pnpm exec tsc --noEmit                                            # exit 0
pnpm exec eslint src/components/auth src/lib/auth src/app/onboarding tests/auth.test.tsx tests/auth-verification.test.tsx tests/auth-verification-mock.test.tsx   # exit 0
pnpm exec vitest run tests/auth.test.tsx tests/auth-verification.test.tsx tests/auth-verification-mock.test.tsx tests/profile.test.tsx tests/mock-org-pages.test.tsx tests/organization.test.tsx   # 6 files, 109 passed
# city (unchanged; consumes the domain channel)
pnpm exec vitest run tests/auth-identity.test.tsx                 # 8 passed
pnpm exec tsc --noEmit -p tsconfig.json                           # exit 0
# e2e (API-mode build into .next-api / dist-api, both gitignored)
$env:NEXT_PUBLIC_DATA_MODE='api'; $env:VITE_DATA_MODE='api'
pnpm run build:api                                                # exit 0
pnpm exec playwright test -c playwright.api.config.ts tests/api-auth-verification.spec.ts tests/api-auth-multitab.spec.ts --project=desktop-chromium
#   first run: 13 passed, 1 failed (harness: the race test looked for the header account menu, which /account doesn't have)
pnpm exec playwright test -c playwright.api.config.ts tests/api-auth-verification.spec.ts --project=desktop-chromium   # 6 passed (after the selector fix)
pnpm exec playwright test -c playwright.api.config.ts tests/api-auth.spec.ts                                         # 7 passed
```

**Totals:**
- Domain auth: 32/32.
- Web, affected files: 109/109.
- City auth identity: 8/8.
- Browser: multi-tab 8/8, verification 6/6, API auth 7/7.

**Not run (by instruction):** full monorepo builds, the full unit suites, unrelated browser specs, and any live test.

## Remaining backend dependencies

These are unchanged from 08C and are for the backend team:
- **BE-01:** SMTP, `EMAIL_FROM` and `APP_URL` production configuration, with a startup check.
- **BE-02:** visible send failures. Resend currently answers 202 "sent" whatever happens.
- **BE-03:** password-reset emails depend on the same transport.
- **BE-04:** server-side verification policy (not implemented here; no gate was added).
- **BE-05:** backend tests for verify, resend, forgot and reset.
- **BE-09:** no endpoint to change an email address.

Discovered during 08D:
- The verify endpoint doesn't identify the account a token belonged to, so the UI can only report the current session's state. That is intended here; an optional future contract could return a non-identifying flag.
- The backend's `fields.token` texts ("Invalid or expired", "Already used") are English strings, not codes. The frontend deliberately doesn't tell them apart.

## Known limitations

- The resend cooldown is in component state. It resets on navigation or reload, which is acceptable as a UX safeguard: the backend's rate limit is the real control (3 per hour in the inspected backend source; the hosted configuration was not checked).
- Cross-tab sync works only within one origin. A standalone city dev server on `:3001` receives no events (an existing limitation), and the city doesn't show verification state anyway.
- A tab without focus that has no confirmed sign-in ignores `email-verified`. It picks up the state at its next focus or sign-in.
- Password reset still clears the local session and broadcasts `signed-out` even when the link was for another account (FE-09). This conservative behaviour was kept as instructed.
- Because the link carries the token in the query string, it **may** be recorded in server or host request logs (FE-10). This is an inference from the link format: no Render or Vercel logs were inspected, so it is not confirmed. Changing the link format is out of scope.

## Owner-run acceptance

1. **Visual and accessibility:**
   - At 320, 375 and 1440 px: `/signup` signed in and signed out; `/onboarding/candidate` and `/onboarding/organization` with an unverified account; `/account` for all three states; `/verify-email` for success, link error and uncertain.
   - Keyboard only, and with a screen reader: the resend status should be announced (`role="status"`) and errors as alerts.
2. **Dev Strict Mode:** run `next dev` in API mode against a local backend with Mailpit, open a verification link, and confirm the button appears (not "link is incomplete").
3. **Real email delivery** (needs BE-01 fixed and an owner-approved test mailbox; never run with mocked tests):
   - Signup email arrives within 5 minutes, in the inbox (not spam), at Gmail and at Outlook.
   - SPF, DKIM and DMARC pass, and the sender is on the verified domain.
   - The link host is the production web origin and the path is `/verify-email`.
   - Confirming shows "Email address confirmed" and `/account` shows "Verified". Reusing the link shows "can't be used".
   - A resend arrives and the earlier link stops working.
   - Forgot → reset works and signs out the account's other sessions.
   - Render logs show no mail errors.

## Git status

**Initial** (before 08D, HEAD `e5e8220`):
```
 M README.md
?? SECURITY-REVIEW.md
?? frontend/seed-preparation/.env.verification.example
?? frontend/seed-preparation/BACKEND_CORRECTION_REQUESTS.md
?? frontend/seed-preparation/LIVE_SEED_VERIFICATION.md
?? frontend/seed-preparation/SEED_RECONCILIATION.md
?? frontend/seed-preparation/scripts/lib/evaluate-auth.mjs
?? frontend/seed-preparation/scripts/verify-live-auth.mjs
?? frontend/seed-preparation/scripts/verify-live.mjs
```

**Final:** the same nine entries, untouched, plus the 08D files:
```
 M frontend/docs/integration/RELEASE_CHECKLIST.md
 M frontend/domain/src/api/auth-channel.ts
 M frontend/domain/src/api/auth.ts
 M frontend/domain/tests/auth.test.ts
 M frontend/e2e/playwright.api.config.ts
 M frontend/web/src/app/onboarding/candidate/page.tsx
 M frontend/web/src/app/onboarding/organization/page.tsx
 M frontend/web/src/components/auth/account-views.tsx
 M frontend/web/src/components/auth/auth-forms.tsx
 M frontend/web/src/lib/auth/api-auth.tsx
 M frontend/web/src/lib/auth/messages.ts
 M frontend/web/tests/auth.test.tsx
?? frontend/docs/integration/AUTH_VERIFICATION_HARDENING.md
?? frontend/e2e/tests/api-auth-verification.spec.ts
?? frontend/web/src/components/auth/email-verification.tsx
?? frontend/web/src/lib/auth/one-time-token.ts
?? frontend/web/src/lib/auth/verification.ts
?? frontend/web/tests/auth-verification-mock.test.tsx
?? frontend/web/tests/auth-verification.test.tsx
```

No backend, database, shared-package, city-source or environment file was changed. Nothing was committed, pushed or deployed.

---

# Assignment 09: final frontend implementation closeout

Scope: the review observations FE-901 to FE-908 on the 08D implementation. Frontend only; no new features and no redesign. Results come from controlled fixtures, so **they are not evidence of production readiness**.

## Repository baseline

- Branch `Frontend-elsuraj`.
- The brief expected HEAD `e5e8220` with uncommitted 08D changes. Actual HEAD was **`c79d2c3` ("authenthication cation closeout")**, the owner's commit of the 08D work, the README change and the eight previously untracked files, on top of `e5e8220`.
- The working tree was clean, so there were no uncommitted 08D changes and no `next-env.d.ts` drift.
- **Initial `git status --short`:** empty.

## Results by requirement

| ID | Concern | Reproduced? | Correction | Files | Regression coverage | Status |
|---|---|---|---|---|---|---|
| FE-901 | Resend feedback, cooldown or pending state leaking between accounts | **Yes.** Account A's "Request accepted" stayed visible after the session became B, including when A's delayed answer arrived after the switch. | `ResendVerificationButton` is keyed by `session.user.id` in both the notice and the status. An account change remounts it, and a late answer for A has no mounted listener. Logout already unmounts it (no session). | `web/src/components/auth/email-verification.tsx` | 2 web tests: delayed answer after the switch; accepted state cleared for B | Fixed and verified |
| FE-902 | Duplicate requests before the pending state renders | **Yes.** 3 synchronous clicks sent 3 resend requests. | Synchronous `useRef` in-flight guard on resend and on verify confirm, cleared in `onSettled`. Button loading and disabled behaviour unchanged; writes still not retried. | `email-verification.tsx`, `web/src/components/auth/auth-forms.tsx` | 1 web test: 3 synchronous clicks each on resend and confirm give 1 request each | Fixed and verified |
| FE-903 (a) | Delayed session answer restoring an identity after logout | No. The session epoch guard discards answers that started before the logout, and sign-out intent gates identity. | None | — | 1 web test: held read, then logout, then a late "signed in" answer stays anonymous | Verified, no change needed |
| FE-903 (b) | Delayed answer overwriting a newly selected organisation | No. `applySession` advances the epoch on an identity or organisation change, so the late read is discarded. | None | — | 1 web test: held org-a read, switch to org-b, release → org-b kept | Verified, no change needed |
| FE-903 (c) | Verification sync joining a read that started before verification | **Yes.** `syncSession` joined an in-flight read and showed "not verified". | `syncSession` now awaits any in-flight read (never cancels it, since it may belong to a revalidation), then starts a fresh read. In the receiving tab, concurrent `email-verified` events share one sync, so a duplicate event doesn't cause a duplicate read. Architecture, logout ordering and cache isolation are unchanged. | `web/src/lib/auth/api-auth.tsx` | 1 web test: held stale read, verify, release → "shows as verified". 08D duplicate-event test still sees 1 read. | Fixed and verified |
| FE-904 | Failed signup leaves the submission guard on | **Yes.** After a 409, an account signed in from another tab still saw the form. | `submitted.current = false` on error, so the signed-in protection applies again. While a request is pending, the domain email check (08D) still refuses an unrelated account. Uncertain outcomes are never resent automatically; a user resubmission of an existing email gets the backend's 409. | `auth-forms.tsx` | 1 web test (failed signup, then signed in elsewhere → signed-in page); 08D domain and web uncertain-signup tests | Fixed and verified |
| FE-905 | Retry-After lost between backend and UI | No. The proxy allow-lists `retry-after` (`domain/src/api/proxy.ts:48`), the client parses it (`client.ts:284`), and the UI shows a wait only when it's present. | None (no test previously checked the proxy) | `domain/tests/proxy.test.ts` | 1 domain test: 429 + `Retry-After: 120` through the proxy into the client gives `retryAfterMs` 120000; without the header, `null` | Verified, coverage added |
| FE-906 | Fixed waits in browser race tests | Yes: `page.waitForTimeout(500)` in the logout-race journey | Replaced with observable completion: an event recorder confirms the signed-out tab received `email-verified`, then a request issued afterwards completes before the count is checked. No other spec touched. | `e2e/tests/api-auth-verification.spec.ts` | The journey itself (14/14 with multi-tab) | Fixed and verified |
| FE-907 | Backend dependencies and overstated claims | Two overstatements in this document: tokens "appear" in host logs, and the resend limit was not attributed to source. | Reworded as unconfirmed inference and as "inspected backend source". The release checklist says email delivery is not confirmed. Consolidated list below. | this file, `RELEASE_CHECKLIST.md` | — | Done |
| FE-908 | Release-blocking cleanup | Scanned the changed auth files: no debug output, no `.only`, no broken imports, no type or lint errors. The API-mode build again rewrote `web/next-env.d.ts` (`.next` → `.next-api`); only that confirmed generated line was restored. | None beyond the above | — | Typecheck and lint | Done |

## Consolidated backend dependencies (owned by the backend team)

1. **Verification email delivery is not confirmed.** No real inbox has received one. The inspected backend source (`backend/api/src/mail/mail.service.ts`) sends with **Nodemailer over SMTP**. A **Resend HTTPS integration was not found** in the inspected baseline; "Resend" appears only in a comment listing SMTP-capable providers. Provider choice, SMTP credentials, `EMAIL_FROM`, the sending domain (SPF, DKIM, DMARC) and `APP_URL` belong to the backend team (08C BE-01).
2. **Password-recovery email delivery is not confirmed.** It uses the same transport (08C BE-03).
3. **Send failures are invisible to the frontend.** `MailService` logs and continues, and resend answers 202 regardless (08C BE-02). The frontend therefore never claims delivery.
4. **Hosted CV upload needs verification** following the backend's switch to PostgreSQL-stored uploads with signed download links (`c9ba3f9`). The Vercel request-body limit (about 4.5 MB, `DEPLOYMENT.md`) still applies to proxied uploads.
5. **Hosted authentication and production deployment acceptance** (Render backend, Vercel frontend, same-origin proxy, cookies) remain outstanding and owner-run.
6. **Backend security and test-data concerns** remain backend responsibilities:
   - `frontend/seed-preparation/BACKEND_CORRECTION_REQUESTS.md` BCR-01 to BCR-07, including one shared password for the seeded logins;
   - 08C BE-04 (no server-side verification policy), BE-05 (no backend tests for verify, resend, forgot and reset), BE-06 (signup partial failure), BE-08 (hardcoded `HASH_SECRET` fallback), BE-09 (no change-email endpoint).
7. **Tokens in request logs (FE-10):** possible because of the query-string link format; not confirmed, since no logs were inspected.

## Commands and results (Assignment 09)

PowerShell. Data-mode variables were set explicitly every time, and `API_PROXY_TARGET` was removed. Mock mode was used for unit tests; API mode for the build and browser runs.

```powershell
# web: reproduction before any fix
pnpm exec vitest run tests/auth-verification.test.tsx -t "Assignment 09"   # exit 1: 5 failed, 2 passed (FE-901 ×2, FE-902, FE-903c, FE-904 reproduced)
# web: after fixes
pnpm exec vitest run tests/auth-verification.test.tsx                      # 45 passed
pnpm exec tsc --noEmit                                                     # exit 0
pnpm exec eslint src/components/auth src/lib/auth tests/auth-verification.test.tsx tests/auth-verification-mock.test.tsx tests/auth.test.tsx   # exit 0
pnpm exec vitest run tests/auth.test.tsx tests/auth-verification.test.tsx tests/auth-verification-mock.test.tsx   # 3 files, 91 passed
# domain
pnpm exec vitest run tests/proxy.test.ts tests/auth.test.ts                # 2 files, 50 passed (proxy 18, auth 32)
pnpm exec tsc --noEmit -p tsconfig.json                                    # exit 0
# browser (fresh API-mode artifacts)
pnpm run build:api                                                         # exit 0
pnpm exec playwright test -c playwright.api.config.ts tests/api-auth-verification.spec.ts tests/api-auth-multitab.spec.ts --project=desktop-chromium   # 14 passed (verification 6, multi-tab 8)
```

- **City:** not rerun. No city file and no shared channel behaviour changed in Assignment 09; the domain channel is unchanged since 08D, when the city auth identity tests passed 8/8.
- **Not run (by instruction):** the full 605-test regression, other browser specs, and anything live or hosted.

## Remaining frontend blockers

None found within this scope. Visual and accessibility polish belongs to Assignment 10. Owner-run checks are still pending: visual and screen-reader review, the `next dev` Strict Mode check, and real-inbox acceptance once the backend confirms its email setup.

## Final git status (Assignment 09)

```
 M frontend/docs/integration/AUTH_VERIFICATION_HARDENING.md
 M frontend/docs/integration/RELEASE_CHECKLIST.md
 M frontend/domain/tests/proxy.test.ts
 M frontend/e2e/tests/api-auth-verification.spec.ts
 M frontend/web/src/components/auth/auth-forms.tsx
 M frontend/web/src/components/auth/email-verification.tsx
 M frontend/web/src/lib/auth/api-auth.tsx
 M frontend/web/tests/auth-verification.test.tsx
```

- No backend, database, shared-package, city or environment file was modified.
- No dependency was added.
- Nothing was committed, pushed, merged or deployed.

# Assignment 11: final frontend acceptance

Assignment 11 re-ran the authentication work above as part of the full frontend regression, with no code changes. Full results: `frontend/docs/FINAL_FRONTEND_ACCEPTANCE_REPORT.md`.

- **Domain:** 212 passed, 5 skipped (live smoke, by design), 0 failed. This includes the Assignment 09 proxy test.
- **Web:** 238/238 passed. This includes the Assignment 09 verification tests.
- **Simulated API browser suite:** 25/25 executions passed. This includes the six email-verification journeys and the eight multi-tab authentication scenarios. Browser fixtures only; no hosted backend was contacted.
- **Unchanged:** every item under "Consolidated backend dependencies" above. Real verification and password-recovery email delivery are still **not confirmed**.
