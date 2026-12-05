# Frontend release checklist

## Implementation status

- [ ] Owner-review Step 12 security remediation
- [ ] Verify cross-tab sign-out/account switching in two browser contexts
- [ ] Verify organisation switching clears prior user/org data
- [ ] Verify standalone city origin revalidation
- [ ] Verify API/mock city bundle separation
- [ ] Verify public/private bundle scans
- [ ] Verify API-mode web build includes `/social/messages` static prerender and succeeds
- [ ] Re-run the three affected API browser workflows: cross-tab sign-out, logout/history and city company navigation
- [ ] Verify responsive web layouts at 320, 375, 390, 768, 1024, 1440 and 1920 px
  - Automated: 132 checks at 320/390/768/1024/1440/1920 have no page overflow after the Assignment 06 fixes.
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
- [ ] Commit the untracked integration layer before release. 180 frontend files are untracked (`??`), including `domain/src/api/*` (`social.ts`, `auth-channel.ts`, …), `city/src/app/query.tsx`, `city/src/scene/interior/ContactShadows.tsx` and `docs/integration/*`. Both apps fail to build without them.
- [ ] City FPS and frame time on a real desktop GPU and a real mobile device; 20-visit HQ memory plateau (see `PERFORMANCE_VERIFICATION.md`)
- [ ] Field LCP/INP/CLS after deployment (lab results are in `PERFORMANCE_VERIFICATION.md`; INP has no lab substitute)
- [ ] Verify day/night visual and lighting states
- [ ] Verify production environment variables are explicit
- [ ] Verify API proxy target and same-origin cookies
- [ ] Verify no live mutations or live account operations
- [ ] Owner review of Assignment 08D email verification UX (see `AUTH_VERIFICATION_HARDENING.md`, "Owner-run acceptance")
  - Automated: domain auth 32/32; affected web tests 109/109; browser verification 6/6, multi-tab 8/8, API auth 7/7.
  - Owner pending: visual and screen-reader review, and the Strict Mode check under `next dev`.
- [ ] **Real email delivery: NOT passed.** Blocked on backend SMTP and `APP_URL` configuration (08C BE-01, BE-02). Run the real-inbox acceptance steps only once the backend confirms the configuration.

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
