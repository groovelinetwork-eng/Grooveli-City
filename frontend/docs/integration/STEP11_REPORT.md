# Step 11 — City API integration

**Status:** Implemented; stopped for owner approval. Step 12 has not started.

## Delivered

- The city now has distinct mock/API entry branches. Mock mode keeps the validated bridge, synthetic city and games data, and does not render the API query provider. API mode uses the shared city-world, HQ, games-catalogue and city-identity queries.
- The 3D city and city directory use the public city-world response for HQs, vacancies, events and district job counts. Unsupported identifiers/districts are omitted. API organizations are bound to authored locations only by stable organization ID and matching district; unmatched company buildings remain generic and non-enterable, including while loading or after an error.
- The web `/city-directory` is available in both data modes: API mode uses the city-world query and never substitutes demo records; mock mode reads the demo store without API calls.
- API identity comes from `/city/me`; failures remain unavailable rather than guest. API mode ignores bridge and cosmetic URL identity data. Games availability is backend-driven; no game client/session functionality is claimed.
- Markets mode selection is explicit. API failures/unconfigured feeds show unavailable/error, never synthetic prices; mock mode uses labelled synthetic prices. Ambient walkers are decorative; named live presence is not claimed.

## Confirmed defects corrected

- API-loading/error world state could briefly expose authored fixture company names and enterable locations. It now renders unmatched company buildings as generic, non-enterable decoration until a stable matching API projection exists.
- The web city-directory route imported `PublicHqProjection` from an entry that does not export it. The type now comes from the domain public entry.

## Verification

Mock data-mode variables were explicitly set to `VITE_DATA_MODE=mock` and `NEXT_PUBLIC_DATA_MODE=mock` for mock-mode tests. API-mode component tests use simulated responses and a module-level API-mode override.

- `pnpm --filter @grooveli/frontend-domain typecheck` — passed.
- `pnpm --filter @grooveli/city typecheck` — passed.
- `pnpm --filter @grooveli/web typecheck` — passed after correcting the city-directory type import.
- Targeted city tests: `api-mode.test.tsx` (3), `auth-identity.test.tsx` (4), `marketFeed.test.ts` (13), `integration.test.tsx` (3) — 23 passed across 4 files.
- Web directory data-mode tests: `city-directory-api.test.tsx` (1) and `city-directory-mock.test.tsx` (1) — 2 passed; API and mock routes assert the opposite data source is not invoked.
- `tests/auth.test.tsx` — the focused route-registration test `registers the Step 2 routes as integrated and keeps business modules pending` passed (1 passed, 32 filtered).
- Targeted ESLint on changed city source/tests and web city-directory source/tests — passed.
- Closeout targeted city suite: `app.test.tsx`, `api-mode.test.tsx`, `auth-identity.test.tsx`, `boundary.test.ts`, `services.test.ts` — 32 passed.
- Final navigation/fallback rerun: 3 passed, 10 filtered.
- Closeout domain navigation suite: `frontend/domain/tests/domain.test.ts` — 25 passed.
- Closeout targeted ESLint for affected city implementation/config/test files — passed after removing two confirmed unused bindings.
- The API-mode cases assert empty loading/error data, stable-ID organization mapping, no bridge/mock records, identity failure handling, and safe city return URLs. Mock-mode checks assert fixtures render without network calls. Market tests assert API failures do not fall back to simulated prices.

No lint, full regression suite, production
 build, browser automation, live API operation or mutation was run.

## Step 11 closeout findings

### Three.js dependency investigation

- `pnpm why` and `pnpm list` resolved exactly one Three.js version: `three@0.170.0`.
- `@react-three/fiber@9.8.2` and `@react-three/drei@10.7.9` resolve compatible peer dependencies to that same Three.js package. No multiple runtime copies were installed.
- The Vite and Vitest configurations now explicitly deduplicate `three`, `@react-three/fiber` and `@react-three/drei`. This is a smallest-compatible safeguard; no dependency versions or upgrades were changed.
- The previously reported warning is not confirmed to represent runtime duplication. Test-environment/jsdom canvas failures and multiple-package loading in browser tooling can look similar, but no duplicate package copy was found. Runtime reproduction remains an owner browser check.

### Rendering and navigation review

- Confirmed existing optimisations: separate mock/API providers, memoised world/building/interactable projections, single-query adapter reads, hidden/interior scene freezing, shared geometry batches, instanced pedestrians/traffic/night lights, viewport DPR/quality presets, frame-loop pause for full-map overlays and delayed HQ/preload resources.
- API query updates do not rebuild the static scene or remount the city shell unnecessarily. Company building names and enterability are updated through memoised world projection.
- Player movement reports at a 5 Hz rate and avoids repeating unchanged React position objects. Camera, market, presence and geometry work remain bounded by existing active-frame, frameloop and quality mechanisms.
- Existing resources dispose traffic/vehicle, texture, pool and game assets through established cleanup effects. No confirmed leak or reconstruction defect was introduced by Step 11; no speculative redesign or measured performance claim is made.
- No camera or mesh action makes application API calls. Data requests come from query hooks or the deliberately selected market feed; mesh/camera movement remains local.
- The city can navigate to headquarters/public company pages, district/public jobs, the candidate dashboard, AI Career Centre, learning/missions/skills/interviews, communities/events, notifications, messages and account experiences. Private links appear only for established mock/API identity.
- Mobile joystick/touch, keyboard controls, reduced-motion settings, day/night switching and non-WebGL fallback remain intact. Games and live presence remain explicitly unavailable; markets show unavailable/error rather than simulated API data.

### Privacy, isolation and bundle verification

- Public projections come only from `@grooveli/frontend-domain/public` and adapted `/city/world` and `/city/hq/{orgId}` DTOs. The public entry and boundary tests exclude HR, payroll, recruitment, applicant and account fields.
- The city bundle leak script now also checks messaging/account/export markers in addition to HR/payroll/applicant markers.
- API identity is public-safe (name, level, avatar), and `/city/me` results are guarded by a session epoch. Auth-channel events advance the epoch, clear session/user/org query state and invalidate identity.
- Standalone city origin ports cannot share a `BroadcastChannel`, but the identity query re-validates and session expiry is backend-authoritative. No private city cache stores messages, export contents or account data.
- The owner verification procedure is: build mock and API artifacts, run each bundle/boundary check, inspect network requests and local storage, and test cross-account/session transitions.

### Browser fixture preparation

- The simulated API browser fixture now answers `/city/me`, `/city/world`, `/city/hq/kestrel-systems` and `/games`. It remains page-routed and makes no live requests.
- Existing prepared assertions cover guest/signed-in identity and non-WebGL fallback. Additional owner-focused assertions should cover a backend-provided organisation/vacancy, city-to-web links, logout cleanup and account switching; no Playwright suite was executed.

## Remaining limitations

- The city-world API provides public projections only; backend authorization and privacy remain authoritative. No frontend-only filtering is treated as authorization.
- The markets backend may return `503 SERVICE_UNAVAILABLE` until a provider is configured; API mode intentionally shows the unavailable state.
- The games catalogue can report availability, but game clients, sessions, invitations and matchmaking are not implemented. Presence/realtime has no backend contract.
- Career missions, personalized progress and AI responses remain web workflows; city screens link to the web app and do not invent API data.
- Static city geometry remains frontend-authored. API companies without a stable matching location appear only in the public directory and are not given an invented building.
- Real-time presence, game clients/sessions and configured market data remain backend-dependent. No measured FPS, GPU, network or bundle-size improvement is claimed.

## Exact owner verification commands (PowerShell)

Mock environment and focused checks:

```powershell
$env:NEXT_PUBLIC_DATA_MODE='mock'
$env:VITE_DATA_MODE='mock'
pnpm --filter @grooveli/frontend-domain typecheck
pnpm --filter @grooveli/city typecheck
pnpm --filter @grooveli/web typecheck
pnpm --filter @grooveli/city exec vitest run tests/app.test.tsx tests/api-mode.test.tsx tests/auth-identity.test.tsx tests/boundary.test.ts tests/services.test.ts
pnpm --filter @grooveli/frontend-domain exec vitest run tests/domain.test.ts
pnpm --filter @grooveli/web exec vitest run tests/city-directory-api.test.tsx tests/city-directory-mock.test.tsx
```

Full owner verification (only when ready):

```powershell
pnpm --filter @grooveli/city lint
pnpm --filter @grooveli/frontend-domain test
pnpm --filter @grooveli/city test
pnpm --filter @grooveli/web lint
pnpm --filter @grooveli/web test
pnpm --filter @grooveli/frontend-e2e build:api
pnpm --filter @grooveli/frontend-e2e test:api
```

The API browser command is simulated and must not use `test:api:live` unless credentials and live approval are explicitly available.

Bundle separation procedure:

```powershell
Remove-Item Env:NEXT_PUBLIC_DATA_MODE -ErrorAction SilentlyContinue
Remove-Item Env:VITE_DATA_MODE -ErrorAction SilentlyContinue
$env:VITE_DATA_MODE='mock'
pnpm --filter @grooveli/city exec vite build --outDir dist-mock --emptyOutDir
node frontend/city/scripts/check-bundle.mjs frontend/city/dist-mock

$env:VITE_DATA_MODE='api'
pnpm --filter @grooveli/city exec vite build --outDir dist-api --emptyOutDir
node frontend/city/scripts/check-bundle.mjs frontend/city/dist-api
```

For mock mode, `dist-mock` should contain only explicitly synthetic public data. For API mode, it must contain no private/HR/payroll/recruitment/message/account markers. Both checks require the correct mode environment and are bundle-verification procedures, not live-backend verification.

## Manual verification scenarios

- Visual: compare desktop and mobile day/night city views; verify district labels, HQ/deep-link panels, the 3D-to-web identity handoff and 2D fallback preserve premium layout and contrast.
- Mobile: verify touch joystick, map/travel, menu links, 2D directory and long panels; confirm no horizontal overflow.
- Accessibility: keyboard traverse, E/Esc interactions, dialog focus, links, reduced-motion mode and screen-reader status text.
- Security: API mode must never show demo bridge identity or bridge data; switch/logout/account changes must clear private links/cache. Public DTO inspection must contain no HR, payroll, recruitment, messaging or account fields.
- Performance: manually check scene switching, opening/closing overlays, day/night transition and HQ entry for stutter. Record FPS/CPU only with browser tooling and report no improvement without a before/after measurement.

## Final lint configuration correction (2026-12-01)

### Root cause

- `pnpm --filter @grooveli/city lint` executes `eslint .`.
- The city ESLint configuration already ignored `dist/**` and `dist-api/**`, but it did not ignore the owner-created `dist-mock/**` directory.
- The city `.gitignore` only listed `dist-api/`; the owner-created `dist-mock/` directory was not named explicitly, although the repository root `dist/` rule did not cover `dist-mock`.
- Owner verification therefore linted generated minified JavaScript inside `dist-mock`, including Three.js output at a minified column near line 3828. Those 4,522 reported errors were generated artifacts, not authored source diagnostics.

### Corrections

- Added `dist-mock/**` to the city ESLint ignore list. `dist/**`, `dist-api/**`, `node_modules/**` and `coverage/**` remain excluded.
- Updated `frontend/city/.gitignore` to ignore `dist/`, `dist-mock/` and `dist-api/`.
- No generated JavaScript or private-data bundle check was modified.
- No broad lint fix or lint-rule suppression was used. Authored `src`, `tests`, `scripts`, Vite/Vitest and TypeScript configuration files remain under ESLint coverage.
- City TypeScript compilation already uses an explicit include for `src`, `tests`, `vite.config.ts`, `vite.api-proxy.ts` and `vitest.config.ts`; generated `dist*` directories were not included.

### Verification

- `pnpm --filter @grooveli/city lint` — passed with zero errors and zero warnings.
- `pnpm --filter @grooveli/city typecheck` — passed.
- `git check-ignore -v` confirmed `dist/`, `dist-mock/` and `dist-api/`, including their `assets` directories, are ignored.
- No application source changes were required, so no additional focused runtime test was necessary.
- Existing source/test lint coverage remains active; the only newly excluded paths are confirmed generated output directories.

### Outstanding investigation

- The full city regression continues to pass 141 tests, but it emits a multiple-Three.js-instances warning from `interiorPerformance.test.ts`.
- This remains a test/runtime investigation for Step 12. It was not redesigned or dependency-upgraded during this lint correction.
