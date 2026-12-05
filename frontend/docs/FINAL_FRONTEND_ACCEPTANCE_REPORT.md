# Final frontend acceptance report (Assignment 11)

- **Date:** 2026-12-05, 20:35:50 to 21:07 (+01:00); about 31 minutes in total
- **Scope:** frontend-only verification
  - No new features, redesign, dependencies, or backend, database or environment changes.
  - Nothing committed, pushed or deployed.
  - No hosted backend contacted.
  - No live or hosted test suites run.
  - No email sent.

> **What this report does and does not claim.** It records that the frontend builds, type-checks, lints and passes its automated and simulated suites in this environment. It does **not** establish that the platform is production-ready. Hosted integration, real email delivery, real devices, assistive technology and the backend dependencies in section 11 remain outstanding.

## 1. Repository baseline

| Item | Value |
| --- | --- |
| Branch | `Frontend-elsuraj` |
| HEAD | `c79d2c354a4382be5cb7d8d7595f1e5d92e90cbf` ("authenthication cation closeout") |
| Working tree at start | 18 modified, 2 untracked; all under `frontend/` |
| Package manager / build tooling | pnpm workspace, Turbo |
| Node test runner / browser runner | Vitest / Playwright (Chromium) |

## 2. Change inventory (uncommitted, preserved)

**Assignment 09: authentication and email closeout (8 files)**
- `docs/integration/AUTH_VERIFICATION_HARDENING.md`
- `docs/integration/RELEASE_CHECKLIST.md`
- `domain/tests/proxy.test.ts`
- `e2e/tests/api-auth-verification.spec.ts`
- `web/src/components/auth/auth-forms.tsx`
- `web/src/components/auth/email-verification.tsx`
- `web/src/lib/auth/api-auth.tsx`
- `web/tests/auth-verification.test.tsx`

**Assignment 10: visual polish (6 paths)**
- `city/src/styles.css`
- `web/src/app/(public)/login/page.tsx`
- `web/src/app/globals.css`
- `web/src/components/shell/app-shell.tsx`
- `web/src/components/ui/primitives.tsx`
- `docs/FINAL_DESIGN_POLISH_REPORT.md` (untracked)

**Assignment 10.1: finishing touches (7 paths; `globals.css` shared with Assignment 10)**
- `web/src/app/(public)/page.tsx`
- `web/src/app/globals.css` (shared with Assignment 10)
- `web/src/app/org/analytics/page.tsx`
- `web/src/components/ui/widgets.tsx`
- `web/tests/components.test.tsx`
- `web/tests/mock-org-pages.test.tsx`
- `web/public/images/grooveli-city-day.webp` (untracked)

**Hero asset**

`web/public/images/grooveli-city-day.webp` is an intentional, tracked-to-be asset:
- WebP (VP8): 1240×930, 153,812 bytes.
- It contains a single `VP8 ` chunk, with no EXIF, XMP or ICC metadata.
- It is captured from the demo city build (synthetic content).

**Scope confirmation.** No file changed under any of these:
- `backend/`
- `packages/`
- any `package.json`
- `pnpm-lock.yaml`
- `turbo.json`
- any `.env*` file

**Files modified during Assignment 11 (documentation only):**
- `docs/FINAL_FRONTEND_ACCEPTANCE_REPORT.md` (this file; new)
- `docs/integration/RELEASE_CHECKLIST.md` (acceptance evidence; three items ticked)
- `docs/integration/AUTH_VERIFICATION_HARDENING.md` (short Assignment 11 section)
- `docs/FINAL_DESIGN_POLISH_REPORT.md`: one factual correction to the mobile header height (section 8).

No application or test source was changed during acceptance.

**Generated files.** `build:api` rewrote `web/next-env.d.ts` (`.next` → `.next-api`). The diff was inspected, confirmed to be generated, and only that file was restored (`git checkout -- frontend/web/next-env.d.ts`). The following build outputs are git-ignored and were regenerated: `city/dist`, `dist-mock`, `dist-api`, `web/.next`, `.next-api`, `web/public/city`. `web/public/city` was left as the mock `city/dist` copy.

## 3. Environment and commands

All runs used an explicit environment that overrides the owner's git-ignored `.env.local` files. Those files were not opened.

```sh
export MSYS2_ENV_CONV_EXCL='*'                 # Git Bash: stop MSYS path conversion (see section 10)
export NEXT_PUBLIC_DATA_MODE=mock VITE_DATA_MODE=mock     # "api" for the API-mode build/suite
export NEXT_PUBLIC_API_BASE_URL=/api/v1 VITE_API_BASE_URL=/api/v1
export NEXT_PUBLIC_CITY_URL=/city/ VITE_WEB_URL=http://localhost:3000
export API_PROXY_TARGET=http://127.0.0.1:9 API_PROXY_TIMEOUT_MS=3000   # non-contact target
unset E2E_LIVE GROOVELI_LIVE_API API_URL VERIFY_ENV_FILE CI NEXT_DIST_DIR VERCEL VERCEL_ENV GROOVELI_DEPLOY_ENV
```

`http://127.0.0.1:9` is the discard port on loopback: nothing listens there, so any accidental proxy call fails immediately. The browser and build logs contain no `ECONNREFUSED`, proxy or hosted-hostname entries, so no request reached it.

## 4. Typecheck and lint (QA-1102, QA-1103)

| Command | Exit | Wall time | Result |
| --- | --- | --- | --- |
| `pnpm --filter @grooveli/frontend-domain typecheck` | 0 | 8 s | Passed |
| `pnpm --filter @grooveli/web typecheck` | 0 | 7 s | Passed |
| `pnpm --filter @grooveli/city typecheck` | 0 | 17 s | Passed |
| `pnpm --filter @grooveli/frontend-domain lint` (`tsc --noEmit`) | 0 | 7 s | Passed: 0 errors, 0 warnings |
| `pnpm --filter @grooveli/web lint` (`eslint .`) | 0 | 18 s | Passed: 0 errors, 0 warnings |
| `pnpm --filter @grooveli/city lint` | 0 | 10 s | Passed: 0 errors, 0 warnings (with `dist*` present) |
| `pnpm --filter @grooveli/frontend-domain api:check` | 0 | — | Passed: "Up to date: 205 operations" (read-only comparison with the local OpenAPI file) |
| `frontend-e2e` typecheck / lint | — | — | Not applicable: the package defines no such scripts |

No lint rule was disabled or changed.

## 5. Unit suites (QA-1104), mock environment

| Package | Files | Tests passed | Failed | Skipped | Vitest duration | Wall | Exit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| domain | 17 passed, 1 skipped (of 18) | 212 | 0 | 5 | 9.02 s | 12 s | 0 |
| web | 26/26 | 238 | 0 | 0 | 73.85 s | 77 s | 0 |
| city | 21/21 | 145 | 0 | 0 | 52.55 s | 56 s | 0 |
| **Total** | **64 run, 1 skipped** | **595** | **0** | **5** | 135.4 s | 145 s | — |

- **Skips:** the 5 skips are `domain/tests/live-smoke.test.ts`, gated by `describe.skipIf(!GROOVELI_LIVE_API)`. They are skipped by design: live suites are out of scope.
- **Reconciliation with the previous baseline** (domain 211 + 5 skipped, web 228, city 145):
  - domain +1: the Assignment 09 proxy test;
  - web +10: 7 from Assignment 09 and 3 from Assignment 10.1 (2 BarChart and 1 analytics).

## 6. Builds (QA-1106, QA-1107)

### Mock production build

| Step | Exit | Time | Notes |
| --- | --- | --- | --- |
| City: `turbo build --filter=@grooveli/city --force` | 0 | 38 s | 784 modules; `check-bundle.mjs` passed |
| Copy: `pnpm --filter @grooveli/web city:copy` | 0 | — | `web/public/city` is identical to `city/dist` |
| Web: `turbo build --filter=@grooveli/web --force` | 0 | 110 s | `/` is 6.97 kB (195 kB first-load JS); BUILD_ID `zqOOfcTfPs1AOG6KoQI49` |
| `dist-mock` build and scan | 0 | 13 s | Scan passed |

Checks against the served mock build (`next start`, :3000):

| Check | Result |
| --- | --- |
| Web serves the city entry point | Passed: `/city/` returns HTTP 200 and references `/city/assets/` |
| Hero image available | Passed: HTTP 200 as `image/webp`, 153,812 bytes. Renders on the landing page via Next image optimisation (`w=640`, natural width 540 at 1440 px). |
| No Three.js runtime on the landing page | Passed: 0 of 15 loaded scripts contain Three.js; 0 WebGL contexts; 0 canvases |

### API-mode production build (compilation only)

| Step | Exit | Time | Notes |
| --- | --- | --- | --- |
| `pnpm --filter @grooveli/frontend-e2e build:api` | 0 | 131 s | Runs the city API build, then the copy, then the web build into `.next-api`. BUILD_ID `61moxbSpcnl1bKexo4i7Y`. `/social/messages` is static (○). |
| `dist-api` bundle scan | 0 | — | Passed |
| Public artefacts (`.next/static`, `.next-api/static`, `dist`, `dist-api`) | — | — | 0 hosted-hostname references, 0 proxy-target values, 0 `API_PROXY_TARGET` names |

Guards:

| Guard | Result |
| --- | --- |
| Web: invalid mode | Throws (passed) |
| Web: production without a mode | Throws (passed) |
| Web: production API mode with same-origin base URL and no `API_PROXY_TARGET` | Throws (passed) |
| Web: valid configurations | Load (passed) |
| City: invalid `VITE_DATA_MODE` | Throws, no output written (passed) |
| City: production without a mode | **Not independently verified.** The owner's `.env.local` supplies a mode and was not modified; confirmed by code inspection only. |

API mode was explicit throughout, and the base URL is same-origin (`/api/v1`). This verifies **compilation and configuration only**. Integration with the hosted backend was not tested (section 11).

## 7. Browser regression (QA-1105)

Both suites ran on the fresh builds above. Retries are not counted; no test was retried or flaky.

| Suite | Projects | Passed | Failed | Skipped | Blocked | Wall | Exit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Mock journeys (`playwright.config.ts`) | desktop-chromium, mobile-chromium | 7 | 0 | 1 | 0 | 80 s | 0 |
| Simulated API (`playwright.api.config.ts`) | desktop-chromium, mobile-chromium | 25 executions (24 unique tests) | 0 | 0 | 0 | 99 s | 0 |

- **Mock journeys:** J1–J6 run on desktop and J7 on mobile. J7 on desktop is skipped by design ("mobile project only").
- **Simulated API suite:**
  - 2 candidate workflows;
  - 8 multi-tab authentication scenarios;
  - 6 email-verification journeys;
  - 5 sign-in, organisation, logout and city-identity tests;
  - 2 candidate profile and missions tests;
  - 1 `@mobile` test, which runs in both projects (hence 25 executions).
  - All backend responses are `page.route` fixtures.
- **Excluded by instruction:** live and hosted specs (`*.live.spec`, `test:api:live`).

## 8. Visual smoke (QA-1108), mock production build, Chromium

The script checked each screen for horizontal overflow, a visible and unobstructed primary element, broken images and page errors. The city ran with SwiftShader WebGL. All screenshots were reviewed by eye.

| Screen | 1440 px | 375 px |
| --- | --- | --- |
| Landing (hero image) | Passed | Passed |
| Sign-in | Passed | Passed |
| Registration | Passed | Passed |
| Candidate dashboard | Passed | Passed |
| Organisation dashboard | Passed | Passed |
| Recruitment: applicant pipeline | Passed | Passed |
| HR: employee directory | Passed | Passed |
| Workforce analytics | Passed | Passed |
| **Hires vs exits chart** | Passed: two series, 6 + 6 bars, legend "Hires / Exits", accessible name lists both values per month | — |
| Organisation mobile navigation drawer | — | Passed: opens, shows links, closes with Escape |
| Public mobile navigation | — | **Failed, then reclassified as a test defect.** See below. |
| City by day | Passed: canvas present; 5 HUD controls, none off-screen or obstructed | — |
| City at night | Passed | — |
| HQ interior (Kestrel Systems) | Passed: 19 controls, none obstructed | — |
| City touch controls | — | Passed at 375×812 (joystick, zoom, rotate, Interact) and 844×390 landscape |

**Public mobile navigation finding.** The smoke script asserted a header height below 120 px; it measured exactly 120 px.

Measured header layout:

| Width | Header height | Layout |
| --- | --- | --- |
| 320–414 px | 120 px | Three rows: brand, actions, one nav row. The 109 px brand and 275 px action group cannot share a line. |
| About 420–720 px | 86 px | Actions beside the brand, nav row below |

At every phone width the nav is one 32 px row that scrolls horizontally (630 px of links in a 353 px box at 375 px). This is the design intent from Assignment 10.

- **Classification:** test defect (an over-strict threshold), not an application defect.
- **Corrected assertion:** "nav is one row and scrollable". It passes.
- **Related documentation fix:** the Assignment 10 report said the header was "about 85 px at 375 px". That figure applies only from about 420 px and is corrected in that report.
- **Observation, not a defect:** at 721 px the desktop header is 131 px because the nav wraps under the brand. This is pre-existing tablet behaviour and was not changed.

**Not independently verified:** real phones and tablets, a real GPU, and screen readers and other assistive technology. Owner testing is outstanding.

## 9. Security and artefact hygiene (QA-1109)

| Check | Result |
| --- | --- |
| Credential patterns in modified and untracked text files | Matches in 2 files, both identical to committed HEAD (none introduced): hosted hostnames as proxy-target test inputs in `domain/tests/proxy.test.ts`; synthetic `pw-…` passwords sent only to `page.route` fixtures in `e2e/tests/api-auth-verification.spec.ts`. |
| Patterns checked | Private keys, AWS, JWT, Resend, `sk-`, GitHub, Slack, SendGrid, long bearer tokens, password or secret literals, Postgres URLs with credentials, hosted hostnames |
| Same scan: `web/public` (including the ignored city copy), `.next/static`, `.next-api/static`, `city/dist`, `city/dist-api` | 0 hits |
| Existing bundle scan (`check-bundle.mjs`) | Passed on `dist`, `dist-mock` and `dist-api` |
| Web bundle-scan script | Not applicable: none exists |
| Hero image metadata | No EXIF, XMP or ICC; synthetic demo content |
| Environment and key files | No `.env`, key or credential files untracked or tracked; only `*.env.example` templates are tracked. Owner `.env.local` and seed-preparation verification files are git-ignored and were not opened. |
| Acceptance logs (26 files) | 0 JWTs, bearer tokens, cookie values, Resend keys or hosted hostnames |
| `next-env.d.ts` | Unchanged at the end (diff empty) |
| `git diff --check` | Exit 0. The LF→CRLF lines it prints are Git `autocrlf` notices, not whitespace errors. |
| Temporary and generated files in the working tree | None. Scripts, logs and screenshots are kept outside the repository. Build outputs are git-ignored. |

## 10. Failures and classification

| # | Failure | Classification | Disposition |
| --- | --- | --- | --- |
| 1 | Unit run 1: 23 of 26 web files and 9 of 21 city files failed with `API base URL "C:/Program Files/Git/api/v1" must use http(s).` | Environment: Git Bash MSYS converted the exported `/api/v1` value into a Windows path | Set `MSYS2_ENV_CONV_EXCL='*'` (verified with a node echo). Every check was re-run from typecheck onward; only the re-run is counted. Run-1 logs were preserved. PowerShell is unaffected. Re-run instructions were added to the release checklist. |
| 2 | Smoke: public mobile navigation header 120 px, against a threshold of under 120 | Test defect | Corrected assertion passes. Documentation figure corrected (section 8). |

No application defect was found, and no application code was changed.

## 11. Status summary

**Passed**
- Typecheck: 3 of 3.
- Lint: 3 of 3, with 0 warnings.
- `api:check`.
- Unit tests: 595.
- Mock builds: city, web and `dist-mock`.
- `build:api`.
- Bundle scans: 3 of 3.
- Web config guards: 3 throw cases plus valid configurations.
- City invalid-mode guard.
- Mock browser suite: 7.
- Simulated API browser suite: 25 executions.
- Serving checks: 4 of 4.
- Visual smoke: 23 of 24, plus 1 reclassified (section 8).
- Hygiene checks.

**Failed:** none outstanding. Two failures were classified and resolved; see section 10.

**Skipped**
- 5 domain live-smoke tests, gated by `GROOVELI_LIVE_API`.
- 1 browser test: J7 on desktop, mobile only by design.
- The live and hosted suites, excluded by instruction.

**Blocked:** none.

**Not applicable**
- e2e typecheck and lint: no scripts exist.
- Web bundle-scan script: none exists.

**Not independently verified**
- Hosted integration: Vercel frontend, Render backend, same-origin proxy, cookies.
- Real verification and password-recovery email delivery.
- Hosted CV upload.
- City company navigation in API mode (it passes in mock mode as J1).
- Mock and API city bundle separation beyond the private-marker scan.
- City production-without-mode guard (code inspection only).
- Real devices and GPUs, screen readers and assistive technology.
- Field Core Web Vitals.

### Outstanding backend dependencies (owned by the backend team; no frontend action taken)

1. Real verification and password-recovery email delivery: **not confirmed**.
2. Resend or SMTP configuration: provider, credentials, `EMAIL_FROM`, sending domain, `APP_URL`.
3. Hosted CV upload verification after the PostgreSQL-stored upload change (`c9ba3f9`).
4. Backend security corrections: BCR-01 to BCR-07, plus 08C BE-04, BE-05, BE-06, BE-08 and BE-09.
5. Production seed-data concerns, including the shared seeded password (BCR list).
6. Backend deployment and environment configuration.
7. Hosted end-to-end acceptance.

Details: `integration/AUTH_VERIFICATION_HARDENING.md`, "Consolidated backend dependencies".

## 12. Final git status

```
 M frontend/city/src/styles.css
 M frontend/docs/integration/AUTH_VERIFICATION_HARDENING.md
 M frontend/docs/integration/RELEASE_CHECKLIST.md
 M frontend/domain/tests/proxy.test.ts
 M frontend/e2e/tests/api-auth-verification.spec.ts
 M frontend/web/src/app/(public)/login/page.tsx
 M frontend/web/src/app/(public)/page.tsx
 M frontend/web/src/app/globals.css
 M frontend/web/src/app/org/analytics/page.tsx
 M frontend/web/src/components/auth/auth-forms.tsx
 M frontend/web/src/components/auth/email-verification.tsx
 M frontend/web/src/components/shell/app-shell.tsx
 M frontend/web/src/components/ui/primitives.tsx
 M frontend/web/src/components/ui/widgets.tsx
 M frontend/web/src/lib/auth/api-auth.tsx
 M frontend/web/tests/auth-verification.test.tsx
 M frontend/web/tests/components.test.tsx
 M frontend/web/tests/mock-org-pages.test.tsx
?? frontend/docs/FINAL_DESIGN_POLISH_REPORT.md
?? frontend/docs/FINAL_FRONTEND_ACCEPTANCE_REPORT.md
?? frontend/web/public/
```

`frontend/web/public/` contains exactly one non-ignored file, `images/grooveli-city-day.webp`. The `public/city/` copy is git-ignored. `git diff --check` exits 0, and `next-env.d.ts` has no diff.

Local servers were stopped; ports 3000, 3001 and 3100 are free. Nothing was committed, pushed, merged or deployed.

## 13. Handover recommendation

The frontend working tree is ready for **owner review and then Assignment 12** (commit, push, PR, handover). The commit should contain the 21 paths above. It must not include build outputs, `.env.local` files or `seed-preparation` local files; all of these are git-ignored.

Before any production release:
- complete the hosted acceptance and backend dependencies in section 11;
- complete the owner checks on real devices, assistive technology and visuals.
