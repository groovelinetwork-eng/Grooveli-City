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

- The resend cooldown is in component state. It resets on navigation or reload, which is acceptable as a UX safeguard because the backend's rate limit (3 per hour) enforces the real limit.
- Cross-tab sync works only within one origin. A standalone city dev server on `:3001` receives no events (an existing limitation), and the city doesn't show verification state anyway.
- A tab without focus that has no confirmed sign-in ignores `email-verified`. It picks up the state at its next focus or sign-in.
- Password reset still clears the local session and broadcasts `signed-out` even when the link was for another account (FE-09). This conservative behaviour was kept as instructed.
- Tokens still appear in server and host request logs, because the link uses a query string (FE-10). Changing the link format is out of scope.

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
