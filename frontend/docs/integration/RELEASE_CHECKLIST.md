# Frontend release checklist

## Implementation status

- [ ] Owner-review Step 12 security remediation
- [ ] Verify cross-tab sign-out/account switching in two browser contexts
- [ ] Verify organisation switching clears prior user/org data
- [ ] Verify standalone city origin revalidation
- [ ] Verify API/mock city bundle separation
  - Assignment 11: `dist`, `dist-mock` and `dist-api` all pass `check-bundle.mjs`. That script checks private-data markers only, not mock-fixture absence in the API bundle, so separation itself was not independently verified.
- [x] Verify public/private bundle scans
  - Assignment 11 (2026-12-05): `check-bundle.mjs` passed on city `dist`, `dist-mock` and `dist-api` after fresh builds.
  - A credential and hosted-hostname pattern scan found 0 hits in `web/public`, `.next/static`, `.next-api/static`, `dist` and `dist-api`.
  - No web bundle-scan script exists (not applicable).
- [x] Verify API-mode web build includes `/social/messages` static prerender and succeeds
  - Assignment 11: `build:api` exited 0; `/social/messages` is listed as static (○).
- [ ] Re-run the three affected API browser workflows: cross-tab sign-out, logout/history and city company navigation
  - Assignment 11: the simulated API suite passed 25/25, including the cross-tab sign-out and logout/history workflows.
  - No test in that suite is identifiable as city company navigation, so that workflow is not independently verified in API mode. It passes in mock mode as journey J1.
- [ ] Verify responsive web layouts at 320, 375, 390, 768, 1024, 1440 and 1920 px
  - Automated: 132 checks at 320/390/768/1024/1440/1920 have no page overflow after the Assignment 06 fixes.
  - Assignment 11 smoke on the mock production build (Chromium):
    - 8 web screens at 1440 and 375 px: no overflow and the primary element is unobstructed.
    - The city at 1440 px (day, night, HQ), 375 px touch and 844×390 landscape: no off-screen or obstructed HUD controls.
  - Owner visual check pending, including 375 px.
- [ ] Verify keyboard, focus, escape, touch and reduced-motion behaviour
  - Automated:
    - mobile drawer focus and Escape;
    - HQ panel focus and Escape;
    - no unnamed controls.
  - Owner pending:
    - screen reader;
    - contrast;
    - real touch;
    - reduced motion.
- [ ] Verify mobile joystick and non-WebGL directory
  - Automated: no overlap at 320–1024, including 844×390 landscape. The 2D fallback has no overflow.
  - Owner real-device check pending.
- [x] Commit the untracked integration layer before release. *Assignment 11: resolved by earlier commits; `git status` shows no untracked integration files (only the Assignment 10 report and the hero image).* 180 frontend files are untracked (`??`), including `domain/src/api/*` (`social.ts`, `auth-channel.ts`, …), `city/src/app/query.tsx`, `city/src/scene/interior/ContactShadows.tsx` and `docs/integration/*`. Both apps fail to build without them.
- [ ] City FPS and frame time on a real desktop GPU and a real mobile device; 20-visit HQ memory plateau (see `PERFORMANCE_VERIFICATION.md`)
- [ ] Field LCP/INP/CLS after deployment (lab results are in `PERFORMANCE_VERIFICATION.md`; INP has no lab substitute)
- [ ] Verify day/night visual and lighting states
- [ ] Verify production environment variables are explicit
  - Assignment 11: the web config guards throw on an invalid mode, on production without a mode, and on production API mode without a proxy target. The city guard throws on an invalid mode.
  - The city's production-without-mode guard was not independently verified (code inspection only).
  - The hosted Vercel and Render settings were not inspected.
- [ ] Verify API proxy target and same-origin cookies
- [ ] Verify no live mutations or live account operations
- [ ] Owner review of Assignment 08D email verification UX (see `AUTH_VERIFICATION_HARDENING.md`, "Owner-run acceptance")
  - Automated: domain auth 32/32; affected web tests 109/109; browser verification 6/6, multi-tab 8/8, API auth 7/7.
  - Owner pending: visual and screen-reader review, and the Strict Mode check under `next dev`.
- [ ] **Real email delivery: NOT passed and not confirmed** (verification and password recovery). The suspected cause, backend SMTP and `APP_URL` configuration (08C BE-01, BE-02), is an inference from source; hosted settings were not inspected. Run the real-inbox acceptance steps only once the backend team confirms the configuration. Consolidated backend dependencies: `AUTH_VERIFICATION_HARDENING.md`, "Assignment 09 closeout".
- [ ] Assignment 09 closeout review (same document): FE-901 to FE-908.

## Automated owner verification

Before verification, explicitly set mock variables:

```powershell
$env:NEXT_PUBLIC_DATA_MODE='mock'
$env:VITE_DATA_MODE='mock'
Remove-Item Env:API_PROXY_TARGET -ErrorAction SilentlyContinue
```

```powershell
pnpm --filter @grooveli/frontend-domain typecheck
pnpm --filter @grooveli/web typecheck
pnpm --filter @grooveli/city typecheck
pnpm --filter @grooveli/frontend-domain lint
pnpm --filter @grooveli/web lint
pnpm --filter @grooveli/city lint
pnpm --filter @grooveli/frontend-domain test
pnpm --filter @grooveli/web test
pnpm --filter @grooveli/city test
pnpm --filter @grooveli/frontend-e2e build:api
pnpm --filter @grooveli/frontend-e2e test:api
```

API verification must use:

```powershell
$env:NEXT_PUBLIC_DATA_MODE='api'
$env:VITE_DATA_MODE='api'
$env:API_PROXY_TARGET='<approved-backend-origin>'
pnpm --filter @grooveli/frontend-e2e build:api
pnpm --filter @grooveli/frontend-e2e test:api
Remove-Item Env:NEXT_PUBLIC_DATA_MODE -ErrorAction SilentlyContinue
Remove-Item Env:VITE_DATA_MODE -ErrorAction SilentlyContinue
Remove-Item Env:API_PROXY_TARGET -ErrorAction SilentlyContinue
```

Acceptance criteria:

- Every owner command exits with code 0.
- City lint remains zero warnings/errors with generated `dist*` artifacts present.
- Mock and API private-data bundle checks pass.
- Simulated API browser tests include no live route or live credential.
- Git status contains no unexpected generated output or environment file.

## Assignment 11 acceptance run (2026-12-05)

Full report: `frontend/docs/FINAL_FRONTEND_ACCEPTANCE_REPORT.md`.

| Check | Result |
| --- | --- |
| Typecheck | domain, web and city all exit 0 |
| Lint | domain, web and city all exit 0; 0 errors, 0 warnings |
| `api:check` | Exit 0; up to date (205 operations) |
| Unit tests | 595 passed, 5 skipped (domain live smoke), 0 failed |
| Mock builds | city, web and `dist-mock` all exit 0; bundle scans pass |
| `build:api` | Exit 0; `dist-api` scan passes |
| Mock browser suite | 7 passed, 1 skipped (J7 desktop, mobile only by design), 0 failed |
| Simulated API browser suite | 25 executions passed (24 unique tests), 0 failed |
| Visual smoke | 27 of 28 checks passed first time. The one failure was the test's own header-height threshold (test defect); corrected assertion passes. |

Notes for re-running:

- **Git Bash:** set `MSYS2_ENV_CONV_EXCL='*'` before exporting `NEXT_PUBLIC_API_BASE_URL=/api/v1`. Otherwise MSYS rewrites the value to a Windows path and 32 unit-test files fail with "must use http(s)". PowerShell is not affected.
- **Data mode:** set explicitly, for example `NEXT_PUBLIC_DATA_MODE=mock`, `VITE_DATA_MODE=mock`, `NEXT_PUBLIC_API_BASE_URL=/api/v1`, `NEXT_PUBLIC_CITY_URL=/city/`. Otherwise git-ignored `.env.local` values apply.
- **Simulated API suite:** needs no reachable backend. A non-contact `API_PROXY_TARGET=http://127.0.0.1:9` satisfies the production config guard without contacting a host.
- **After `build:api`:** inspect `frontend/web/next-env.d.ts` (it is rewritten to `.next-api`) and restore only that file.
