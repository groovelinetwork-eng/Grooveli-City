# Step 12 — Security remediation and release closeout

## Executive summary

Step 12 remediated the confirmed HIGH cross-tab authentication finding in the web and city frontend providers. Auth-channel events now gate private rendering, advance the session epoch, cancel private in-flight queries and clear session/user/org caches before backend revalidation. No backend or dependency changes were made.

## Security findings

| Priority | Finding | Status |
|---|---|---|
| P1/HIGH | Cached authenticated web state remained visible during cross-tab sign-out/account-switch revalidation | **Remediated at implementation level** |
| P1/HIGH | City `/city/me` responses could repopulate stale identity after auth-change events | **Remediated at implementation level** |
| P1/HIGH | Private 401 responses invalidated only the session query, retaining private cached UI | **Remediated at implementation level** |
| P1/HIGH | Logout kept private UI visible until the backend logout promise resolved | **Remediated at implementation level** |

The web provider:

1. Receives only event type metadata from `BroadcastChannel`; no identity or credentials are trusted from the event.
2. Immediately sets `revalidating`.
3. Advances the session epoch.
4. Cancels session/user/org queries.
5. Clears private caches and mutation state.
6. Removes the previous session key.
7. Fetches `GET /auth/session` with stale data removed and a new sequence guard.
8. Restores private rendering only after the backend-confirmed session result.

Network/server revalidation failures remain unavailable/error states. Explicit sign-out events mark local sign-out, and anonymous backend confirmation renders the signed-out experience.

The city provider performs the equivalent cache/epoch revalidation and keeps public/static world content available. Standalone city origins remain limited because `BroadcastChannel` cannot cross ports.

## Three.js investigation

- `pnpm list`/`pnpm why` resolve one `three@0.170.0`.
- There is no second Three.js pnpm package.
- Fiber `9.8.2` and Drei `10.7.9` resolve peers to the same `three@0.170.0`.
- City Vite and Vitest already deduplicate Three.js, Fiber and Drei.
- Direct source imports are consistently the package root or supported addon entry points.
- The warning reproduced in `interiorPerformance.test.ts` under jsdom/Vitest, but no production bundle composition or installed peer dependency evidence showed actual runtime duplication.
- Matching `THREE.REVISION` values do not prove one runtime module instance. Browser module/constructor identity, bundle composition and real WebGL execution are required.
- No dependency upgrade or module alias redesign was performed.
- Owner browser reproduction should be done on the existing production artifact and a real WebGL context. Confirm the browser devtools module graph or a runtime `THREE.REVISION` identity check rather than relying on console text alone.

## Performance and production findings

- Existing production artifacts remain approximately 1.67 MB for each of the mock and API JS asset sets. This is an existing artifact size observation, not a Core Web Vitals measurement.
- Existing city optimizations include hidden scene freezing, static batching, instancing, quality presets, DPR control, HQ texture reuse and player update throttling.
- No camera/mesh frame logic calls application APIs.
- No measured FPS, memory, LCP, INP or CLS result is claimed.
- Production browser performance remains owner-measured with hardware/network/quality recorded.

## Remaining artifacts

The owner also requested release checklists and runbooks. The following files will be maintained alongside this report:

- `frontend/docs/integration/RELEASE_CHECKLIST.md`
- `frontend/docs/integration/PRODUCTION_RUNBOOK.md`
- `frontend/docs/integration/PERFORMANCE_VERIFICATION.md`

## Files changed

- `frontend/web/src/lib/auth/api-auth.tsx`
- `frontend/web/src/components/auth/auth-boundary.tsx`
- `frontend/web/tests/auth.test.tsx`
- `frontend/city/src/app/query.tsx`
- `frontend/city/tests/auth-identity.test.tsx`
- `frontend/docs/integration/DECISIONS.md`
- `frontend/docs/integration/README.md`
- `SECURITY-REVIEW.md`

## Feature-family audit matrix

| Feature family | Evidence reviewed | Review method | Findings | Severity | Status | Remaining verification |
|---|---|---|---|---|---|---|
| Public experience and city entry | Web public pages, route registry, city directory, browser API fixture | Source and targeted test review | API/mock route separation is preserved; public city fixture leakage was previously corrected | P2 | Verified source-level | Owner browser/visual acceptance |
| Candidate/jobs/applications | Feature inventory, API hooks/components and existing focused tests | Source/contract review | Confirms idempotent application handling and canonical routes | P1/P2 | Not rerun broadly | Full owner regression |
| Career/AI/learning | Career hooks, assistant hooks and inventory | Source review | AI unavailable states remain honest; application confirmation remains separate | P1 | Source reviewed | Live AI unavailable by contract |
| Organisation/workspace | Session/org hooks, route guards, shell and API fixture | Source/test review | No frontend-only authorization; active org scope remains backend-owned | P1 | Source reviewed | Owner org-switch browser check |
| Recruitment/HR/payroll | Feature inventory, org/hr/payroll source boundaries and prior tests | Source review | Sensitive private data remains outside city public projections | P1 | Source reviewed | Full owner package regression |
| Engagement/social/messaging | Social hooks/views and API tests | Source/contract review | Private conversations remain user-scoped and backend-authoritative | P1 | Source reviewed | Simulated multi-tab browser |
| Account management/export/deletion | Account views, API account service and auth tests | Source/test review | Export/deletion remain confirmation, uncertainty and cache-cleanup focused | P1 | Source reviewed | Owner browser/live restrictions |
| City 3D/directory | City app/query/world-data/directory and existing tests | Source/test review | Public Hq/vacancy projection, fallback and API mode isolation remain intact | P2 | Source reviewed | Real WebGL and visual acceptance |

## UI/UX and accessibility source findings

- Shared protected routes and dialogs remain based on React DOM, semantic headings and status text.
- City menu/account links reuse existing web routes and are omitted for guests.
- Long tables are partially represented through existing table components; deliberate contained scrolling remains acceptable.
- Source review found no confirmed P0/P1 UI defect beyond the authentication state correction.
- Dialog focus trapping and full manual screen-reader behavior were not exercised; owner accessibility verification remains required.
- Horizontal overflow and mobile city controls were not visually measured in this closeout.

## Verification performed

- Web typecheck — passed.
- City typecheck — passed.
- Web targeted auth test file — 35 passed.
- Web auth test file after private-401/logout corrections — 37 passed.
- City auth identity test file — 5 passed.
- Targeted ESLint for changed web/city auth files — passed.
- Prepared API Playwright multi-tab spec discovery — 15 tests listed in 6 files; 4 new multi-tab/city scenarios included.
- The web tests include deferred cross-tab sign-out and rapid consecutive auth-event assertions.
- The city test includes a deferred old `/city/me` response followed by a confirmed auth event.
- Final affected API browser rerun: 3 passed: cross-tab sign-out, logout/history, and city signed-in company navigation.

No live API operations, comprehensive builds, browser suites or full regressions were run.

## Remaining verification

Prepare and execute simulated multi-tab browser coverage owner-side:

```powershell
$env:NEXT_PUBLIC_DATA_MODE='mock'
$env:VITE_DATA_MODE='mock'
pnpm --filter @grooveli/web exec vitest run tests/auth.test.tsx
pnpm --filter @grooveli/city exec vitest run tests/auth-identity.test.tsx
pnpm --filter @grooveli/web typecheck
pnpm --filter @grooveli/city typecheck
pnpm --filter @grooveli/web exec eslint src/lib/auth/api-auth.tsx src/components/auth/auth-boundary.tsx tests/auth.test.tsx
pnpm --filter @grooveli/city exec eslint src/app/query.tsx tests/auth-identity.test.tsx
```

## API production web build blocker correction

### Original failure

The owner reported `pnpm --filter @grooveli/frontend-e2e build:api` failing at:

```text
Export encountered an error on /(public)/social/messages/page: /social/messages, exiting the build.
```

### Complete originating exception

Reproducing the API-mode Next.js build with `NEXT_PUBLIC_DATA_MODE=api`, `VITE_DATA_MODE=api` and `NEXT_DIST_DIR=.next-api` produced:

```text
useSearchParams() should be wrapped in a suspense boundary at page "/social/messages".
Error occurred prerendering page "/social/messages".
Export encountered an error on /(public)/social/messages/page: /social/messages.
Next.js build worker exited with code: 1.
```

### Confirmed root cause

`frontend/web/src/app/(public)/social/messages/page.tsx` rendered `ApiMessagesPage` directly. `ApiMessagesPage` in `api-social-views.tsx` calls `useSearchParams()` to read `conversationId`. The route did not provide a `Suspense` boundary, so Next.js 15 production prerendering could not statically render the search-param-dependent client component.

No authentication, query, city or proxy exception was the root cause. The failure is specifically the missing route-level Suspense boundary.

### Correction

- Added `Suspense` around the mode branch in `frontend/web/src/app/(public)/social/messages/page.tsx`.
- Kept the API/mock branch unchanged.
- Preserved `conversationId` deep-link handling inside `ApiMessagesPage`.
- No dynamic-render opt-out or route-wide mocking was introduced.
- Authentication and private-cache/session protections remain unchanged.

### Verification

- Web typecheck — passed.
- Targeted ESLint for the messages page and social component — passed.
- Mock messaging and auth tests — 41 passed across `mock-social-route.test.tsx`, `social-closeout.test.tsx`, and `auth.test.tsx`.
- API-mode web build:

```powershell
$env:NEXT_PUBLIC_DATA_MODE='api'
$env:VITE_DATA_MODE='api'
$env:NEXT_DIST_DIR='.next-api'
Remove-Item Env:API_PROXY_TARGET -ErrorAction SilentlyContinue
pnpm --filter @grooveli/web exec next build
```

Result: passed. Next generated 75 static pages and listed `/social/messages` as static, with no prerender exception.

The owner should stop further build execution after final combined verification if the existing build configuration remains successful.

## Final three-browser-failure closeout

### Failure A — cross-tab sign-out

- Classification: fixture defect.
- Root cause: the deferred `/auth/session` hold was global and could block session reads on the initiating tab before the account sign-out control rendered.
- Correction: the hold is now scoped to the receiving page; the initiating page completes authentication and opens `/account` before the hold and actual sign-out action are used. Cleanup always releases the deferred response.
- Browser result: passed.

### Failure B — logout redirect and history

- Classification: confirmed application navigation race.
- Root cause: account sign-out was not coordinated as a single explicit logout transition. The generic protected-route redirect could replace the mutation's intended `/login?signedOut=1` result.
- Correction: sign-out immediately enters provider local sign-out gating, and `useLogout` owns the server-confirmed logout result and cache cleanup. The mutation navigates to confirmed or unconfirmed signed-out login state after logout handling; private state is gated before successful navigation.
- Browser result: passed.

### Failure C — city company profile

- Classification: fixture/test interaction defect plus missing room-level company link.
- Root cause: the test expected a company-profile link without opening the authenticated organisation/HQ; the 2D directory screenshot showed the Kestrel room station list.
- Correction: the 2D HQ room now shows a stable `Kestrel Systems HQ` heading and `Company profile` link to `/companies/kestrel-systems`. The fixture retains the public organisation and vacancy.
- Browser result: passed.

No live API route was used. The exact three-test rerun passed 3/3:

```powershell
pnpm --filter @grooveli/frontend-e2e exec playwright test -c playwright.api.config.ts tests/api-auth-multitab.spec.ts tests/api-auth.spec.ts -g "cross-tab sign-out removes private content|logout ends the session|the city shows the signed-in identity"
```

Owner browser acceptance must cover sign-out/account switching in two tabs with a deliberately deferred session response, logout history/back behaviour, organisation switching, and standalone web/city production origins.

## Two-phase cross-tab logout closeout (2026-12-03)

### Confirmed gaps and root causes

| Gap | Root cause | Correction |
|---|---|---|
| Concurrent logouts each sent `POST /auth/logout` | Single flight relied on per-hook `isPending`. Mutation keys do not deduplicate, and the logout purge clears the mutation cache mid-flight. | The provider owns a single-flight `logout()` (shared promise and `logoutPending`). `useLogout` and the sign-out button use it. |
| Obsolete `logout-complete`/`logout-failed` from user A signed out a newer user B | Events were accepted whenever no logout was pending, and `signed-in` only cleared the pending id. | Per-transition phases (`pending`, `recovered`, `obsolete`). A confirmed sign-in, local or cross-tab, marks earlier logouts obsolete, and their events are ignored. An initiating tab whose logout was overtaken by a confirmed sign-in does not clear it; it re-checks with the backend. |
| A receiving tab waited forever when the completion never arrived | No timeout and no signal from a closing initiating tab. | Recovery timer (`logoutTiming.recoveryMs`, 150 s), and `pagehide` in the initiating tab posts `logout-failed`. Either way the receiving tab ends signed out locally (unconfirmed notice) and never restores the old identity on its own. A late real completion still applies. |
| Focus refetches, 401 re-checks and late answers could re-expose identity after a sign-out intent | Status precedence let `revalidationError`/authenticated data win. The 401 guard read a stale `signOutIntent` closure. | After a sign-out intent, status is `anonymous` and session is `null` until a confirmed sign-in. The 401 guard uses refs. |
| Receiving tabs stopped on "Redirecting to sign in", which never redirected | The boundary suppressed the redirect on sign-out intent but still rendered the redirect spinner. | Explicit "You're signed out" state with a sign-in link (and the unconfirmed notice when relevant). |
| Unconfirmed logout left a "Session check failed" dead end | `revalidationError` was never cleared by a later sign-in. | `applySession` clears it. An unconfirmed logout shows as signed out locally with an explanatory notice. |
| City had the same obsolete-event, missing-completion and focus-restore gaps | Same design as the web provider. | Same phases, recovery timer and local sign-out flag. Public world, directory and HQ are unaffected. |

### Files changed in this closeout

- `frontend/domain/src/api/auth-channel.ts`: adds `logoutTiming` and `newLogoutTransitionId`.
- `frontend/web/src/lib/auth/api-auth.tsx`: single-flight `logout()`, transition phases, recovery timer, `pagehide` signal, status precedence, ref-based 401 guard.
- `frontend/web/src/components/auth/auth-boundary.tsx`: explicit signed-out state.
- `frontend/web/src/components/auth/account-menu.tsx`: the button uses the provider's pending flag; it no longer gates twice.
- `frontend/city/src/app/query.tsx`: equivalent city identity protection and recovery.
- Tests:
  - `frontend/web/tests/auth.test.tsx`: 7 new two-phase tests; one assertion changed from the never-redirecting spinner to the signed-out state.
  - `frontend/city/tests/auth-identity.test.tsx`: 3 new tests.
  - `frontend/e2e/tests/api-auth-multitab.spec.ts`: rewritten fixture (held logout, `/city/me`, request counts, event recording); 8 scenarios.

### Verification executed in this closeout (2026-12-03)

| Command (from `frontend\`, data mode set to mock first) | Exit | Result |
|---|---|---|
| `pnpm --filter @grooveli/frontend-domain typecheck` | 0 | clean |
| `pnpm --filter @grooveli/web typecheck` | 0 | clean |
| `pnpm --filter @grooveli/city typecheck` | 0 | clean |
| `npx eslint` on the 4 changed web auth files (in `web\`) | 0 | clean |
| `npx eslint src/app/query.tsx tests/auth-identity.test.tsx` (in `city\`) | 0 | clean |
| `npx vitest run tests/auth.test.tsx` (in `web\`) | 0 | **44 passed** (37 before, plus 7 new) |
| `npx vitest run tests/auth-identity.test.tsx` (in `city\`) | 0 | **8 passed** (5 before, plus 3 new) |
| `npx playwright test -c playwright.api.config.ts --list tests/api-auth-multitab.spec.ts` (in `e2e\`) | 0 | **8 tests listed** (discovery only) |

The unit tests prove each of the following with real assertions:
- The `logout-begin` event is received while the held `POST /auth/logout` is unanswered.
- Both tabs drop identity (account menu, session, private content) and their private cache entry before completion.
- The exact `begin`/`complete` event pair is sent with one transition id.
- Two `useLogout` hooks, a direct `auth.logout()` call and repeated clicks make one POST.
- A stale authenticated answer, a real focus refetch that reaches the backend, a private 401 and `refresh()` cannot restore identity after logout began.
- Missing completion recovers. `pagehide` recovery works, and a late completion still applies.
- User B survives obsolete user A events, with no extra session check, in both a receiving and the initiating tab.
- In the city, identity hides at begin and stays guest after a stale focus refetch. User B survives obsolete events. Missing completion recovers. Public controls stay rendered throughout.

**Not executed:**
- Full regressions and builds.
- Live API checks.

The earlier "3/3 browser rerun" above is historical. It used test titles that were replaced in this closeout.

### Owner verification commands (PowerShell, from `frontend\`)

```powershell
$env:NEXT_PUBLIC_DATA_MODE='mock'; $env:VITE_DATA_MODE='mock'
pnpm --filter @grooveli/web exec vitest run tests/auth.test.tsx
pnpm --filter @grooveli/city exec vitest run tests/auth-identity.test.tsx
Remove-Item Env:NEXT_PUBLIC_DATA_MODE, Env:VITE_DATA_MODE -ErrorAction SilentlyContinue
pnpm --filter @grooveli/frontend-e2e build:api
pnpm --filter @grooveli/frontend-e2e exec playwright test -c playwright.api.config.ts tests/api-auth-multitab.spec.ts tests/api-auth.spec.ts
Remove-Item Env:NEXT_PUBLIC_DATA_MODE, Env:VITE_DATA_MODE, Env:NEXT_DIST_DIR -ErrorAction SilentlyContinue
```

### Playwright correction (2026-12-03)

- **Owner run before the correction:**
  - API production build passed.
  - Existing API authentication scenarios: 7/7.
  - New multi-tab scenarios: 3/8; five timed out.
- **Root cause (test-only, confirmed from traces):** on `/app`, the only Sign out button is inside the collapsed account menu. The new scenarios clicked `getByTestId('sign-out')` without opening the menu, so the locator resolved to a hidden button. The passing `api-auth.spec.ts` logout test uses the visible button on `/account`.
- **Corrections, in `frontend/e2e/tests/api-auth-multitab.spec.ts` only:**
  - **Sign-out through the visible UI:** `openAccountMenu`/`signOutViaMenu` open the menu, assert the button is visible, then click it.
  - **Repeated-click scenario:** no longer uses `force` or `dispatchEvent`. It sends a real double-click, then asserts:
    - one POST;
    - exactly one correlated `logout-begin`/`logout-complete` pair in another tab;
    - while the POST is held, the private shell, including the Sign out control, is removed rather than disabled, with no identity shown.
  - **Sleeps replaced:**
    - User B scenario: waits for the correlated logout completion to reach the tab.
    - Unconfirmed scenario: waits for a real `GET /auth/session` from the tab, triggered by a non-sign-in revalidation (`organization-changed`), then asserts identity stays hidden.
  - **Preserved:** held responses, event correlation and request counts.
- **Observation:** in the settled signed-out state, a focus signal past the freshness window sends no session request. The session observer rebinds only on a later render. This cannot expose identity, and focus-refetch protection remains proven by the web and city unit tests. It is not treated as an application defect.

**Browser results (executed against the existing API build; no rebuild, no live backend):**

| Run | Result |
|---|---|
| `-g "logout-begin reaches the other tab"` (interaction check) | 1 passed |
| 4 remaining affected scenarios (first run) | 3 passed, 1 failed: repeated-click asserted a disabled button that is correctly removed |
| Corrected repeated-click scenario | 1 passed |
| Corrected unconfirmed scenario | 1 passed |
| `pnpm --filter @grooveli/frontend-e2e exec playwright test -c playwright.api.config.ts tests/api-auth-multitab.spec.ts` | **8/8 passed** |

No application code changed in this correction, so no rebuild was needed.

### Remaining limitations

- A tab that never received `logout-begin` and gets an unknown completion re-checks with the backend rather than forcing sign-out.
- A logout overtaken by a newer sign-in may still end the newer cookie server-side, because one browser holds one cookie. The next backend check shows the truth (`expired`).
- Standalone city dev origins receive no cross-tab events (`BroadcastChannel` is per origin).
- The 150 s recovery window is a frontend choice covering cold-start logout plus confirmation. It is not a backend guarantee.

## Visual and UX polish — Assignment 03 (2026-12-03)

| ID | Correction | Files |
|---|---|---|
| UI-001 | The personal home subtitle now reads "Track your applications, build your skills and find your next opportunity." (replaces "Career tools are being connected to live data step by step.") | `web/src/components/auth/account-views.tsx` |
| UI-002 | Dark sidebar scrollbar: `color-scheme: dark`, thin translucent thumb on a transparent track (`scrollbar-width`/`scrollbar-color`), WebKit fallback with a rounded thumb and hover state, `scrollbar-gutter: stable`. Scrolling, focus order and the mobile drawer are unchanged. | `web/src/app/globals.css` (`.sidebar`) |
| UI-003 | City-origin strip: now a slim, low-contrast bar (surface-2 background, muted text, 32px high) instead of the navy gradient. Copy is "From {district} in Grooveli City". The "↩ Return to the city" link (same district deep link) and Dismiss (now an ✕ with an accessible name) are kept. | `web/src/components/providers.tsx`, `web/src/app/globals.css` (`.banner-city`) |
| UI-004 | HQ company signage: new `fitBlock` helper. Names shrink on one line only to about 72% of full size, then wrap onto two lines (at least 50px on the logo sign, 38px on the culture wall). An ellipsis is a last resort on the final line. The lockup stays vertically centred on the logo mark, and the tagline moves below the wrapped name. | `city/src/scene/hq/hqTextures.ts` (`logoTexture`, `cultureTexture`) |
| UI-005 | Lobby information totem: brand-colour header band, larger high-contrast type (welcome 46px, company 30px, notice titles 30px in #f8fafc, dates in #cbd5e1), a divider, and a flowing layout so long company names no longer collide with the notices. Notice cards have a brand accent stripe and adaptive height (up to 3 title lines). Same canvas size and 3D placement. | `city/src/scene/hq/hqTextures.ts` (`announcementsTexture`) |
| UI-006 | HQ toolbar: stations grouped as Visit, Careers, Workplace and Members only (🔒, red outline, accessible group name stating that staff tools check access). Groups have visible captions. A hint line names the hovered or focused station (mouse, keyboard, touch), and `title`/`aria-label` are kept. Buttons stay 40×40. At 720px or narrower the groups scroll horizontally with snap instead of overflowing. Other rooms keep a single ungrouped row. No station is dropped. | `city/src/app/interiors.ts` (`HQ_STATION_GROUPS`, `stationGroupsFor`), `city/src/ui/panels.tsx` (`StationList`), `city/src/styles.css` |

**Tests:** `city/tests/app.test.tsx` (HQ deep-link test) now also asserts:
- the four group names and order;
- every HQ station appears exactly once;
- the members group keeps its lock and `is-restricted` class;
- keyboard focus updates the hint line.

**Verification executed (data mode set to mock first):**

| Check | Result |
|---|---|
| `pnpm --filter @grooveli/web typecheck` / `@grooveli/city typecheck` | exit 0 / exit 0 |
| ESLint: `providers.tsx`, `account-views.tsx` (web); `panels.tsx`, `interiors.ts`, `hqTextures.ts`, `tests/app.test.tsx` (city) | exit 0 |
| `city: npx vitest run tests/app.test.tsx tests/api-mode.test.tsx` | 16 passed |
| `web: npx vitest run tests/auth.test.tsx -t "personal home"` | 1 passed |

**Not executed:**
- Browser and visual checks.
- Builds and full suites.

The canvas textures (UI-004, UI-005) cannot render in jsdom, so their layout is verified only by review until your visual acceptance.

**Limitations:**
- Names that are a single very long word are still ellipsized on the sign: there is no break point.
- Department blade signs and wayfinding signs keep their one-line fit.
- The scrollbar styling follows each browser's support; Safari uses the WebKit fallback.
- The toolbar hint line is visual only. Screen readers get each button's name and its group directly.

**Owner visual acceptance:**
1. **`/app` (signed in):** check the new subtitle under "Welcome, …".
2. **Sidebar:** in any `/app` or `/org` page with a long sidebar, at a short window height, check that the thumb is dark and thin, with no white track. Check scrolling with the wheel and with Tab through the links.
3. **City banner:**
   1. From `/city/`, open any web link (for example an HQ Careers board link).
   2. Check the slim "From {district} in Grooveli City" strip on the web page.
   3. "↩ Return to the city" should go back to the same district.
   4. ✕ should dismiss the strip.
4. **HQ signage:** open a company HQ with a long name (for example `/city/?org=<id>` → Enter headquarters). Check the lobby sign and the culture wall: no clipping, no overlap, and a two-line wrap when needed.
5. **Lobby information totem** ("Visitor information"):
   - readability up close and at the default camera;
   - with 0, 1 and 3 public announcements.
6. **HQ toolbar:**
   - **Desktop:** check the groups and captions, the hover and keyboard (Tab) hint, and that the 🔒 Members only group is visible.
   - **Narrow (≤720px) and touch:** the bar scrolls horizontally with no page overflow, and tapping a station opens its panel.
   - **Esc and "Leave building":** still work.

## Final frontend optimisation — Assignment 06 (2026-12-03)

Method: a Playwright (Chromium) audit of the mock production builds, run with deterministic fixtures only.
- **Web layouts:** 22 routes × 6 widths (132 checks).
- **City:** 7 viewports, the HQ at 3 viewports, and the 2D fallback.
- **Lab web vitals:** 15 routes, each on desktop and throttled mobile.

City render statistics and GPU memory were read from the dev-only `window.__grooveli*` hooks. Full numbers are in `PERFORMANCE_VERIFICATION.md`.

### Confirmed defects and corrections

| ID | Severity | Defect (evidence) | Correction | Files |
|---|---|---|---|---|
| OPT-01 | High | City GPU memory grew on every interior visit. The renderer's texture count went from 105 to 201 over 10 HQ entry/exit cycles; geometries went from 499 to 833. Cause: drei `ContactShadows` memoises its two 1024² render targets on the `scale` array's identity. HQ and AI Center pass an inline array, so every room re-render allocated a new pair. drei also never disposes them. Separately, `Lathe` geometries were never disposed. | Added a local `ContactShadows` with the same technique and shaders. Its resources depend on the numeric size only and are disposed on unmount. `Lathe` now disposes its geometry. Measured after the fix: textures flat at 91–94 across 10 cycles, and identical HQ draw calls on every visit. | `city/src/scene/interior/ContactShadows.tsx` (new), `hq/HqOffice.tsx`, `ai/AiCenter.tsx`, `apartment/Apartment.tsx`, `apartment/Furniture.tsx` |
| OPT-02 | High (a11y) | Below 900px the closed mobile drawer was only translated off-screen. Its links stayed in the Tab order (16 invisible Tab stops measured on `/app`), opening it did not move focus, and Escape did not close it. | The closed drawer is `visibility: hidden` once it has slid out. Opening moves focus to its first link; Escape closes it and returns focus to the toggle. The toggle has `aria-controls`. Measured: 0 hidden Tab stops; focus and Escape correct. | `web/src/components/shell/app-shell.tsx`, `web/src/app/globals.css` |
| OPT-03 | Medium | `/org/recruitment/pipeline` scrolled the whole page sideways by 277–725px at every width up to 1024px. The kanban's `.sr-only` labels are absolutely positioned and escaped the board's scroll container. | `.kanban { position: relative; }` | `web/src/app/globals.css` |
| OPT-04 | Medium | Cards on `/opportunities` and `/app/jobs` overflowed by 16px at 320px: the grid minimum (320px) is wider than the content box (288px). | The shared `.grid` uses `minmax(min(var(--min), 100%), 1fr)`, which changes nothing wherever there is room. | `web/src/app/globals.css` |
| OPT-05 | Medium | Lab CLS above target on throttled mobile: `/opportunities` 0.145, `/login` 0.145, `/signup` 0.133 (desktop 0.05–0.08). Cause: the public footer moved when client-only content (`Suspense` around `useSearchParams`) arrived. | The public `<main>` has a minimum height of one small-viewport height (minus the smallest header), so the footer starts below the fold. CLS measured 0 on all 20 route/profile runs. | `web/src/app/(public)/layout.tsx`, `web/src/app/globals.css` |
| OPT-06 | Medium | The HQ station toolbar was capped at half the viewport: `left: 50%` limits the shrink-to-fit width. On a landscape phone (844×390) the groups stacked in 4 rows across the middle of the scene; at 1440px they used 2 rows. | `.interior-bar { width: max-content; }`, still bounded by the existing max-width and touch-layout rules. The single scrolling row now also applies at `max-height: 520px`. Measured: 844×390 gives one row of 464px between the joystick and the zoom controls; 1440 gives one row of 980px. | `city/src/styles.css` |
| OPT-07 | Low | Every city load logged `BufferGeometry.toNonIndexed(): already non-indexed` four times (tree canopies). | Convert only indexed inputs; the geometry produced is identical. | `city/src/scene/city/Props.tsx` |
| ENG-001 | Low (test-only) | See below. | Vitest resolves fiber/drei through Vite's `module` field. | `city/vitest.config.ts` |

**Tests added:**
- `web/tests/components.test.tsx`: the drawer moves focus inside when opened; Escape closes it and returns focus; `aria-controls` is set.

The GPU-resource fixes cannot run in jsdom (no WebGL). They are verified by the browser measurements above.

### ENG-001 — Three.js "multiple instances" warning: resolved, test-only

- **Unit tests (reproduced):**
  - Before the fix, only `tests/interiorPerformance.test.ts` emitted it.
  - Stack trace: `three.cjs` ← `@react-three/fiber/dist/events-*.cjs.dev.js` ← `react-three-fiber.cjs.js` ← `src/scene/sceneActive.ts`.
  - Fiber 9.8.2 has no `exports` map; its ES module build is reachable only through `module`. Vitest's Node resolver therefore loaded fiber's CommonJS build, which `require()`s `three.cjs`, next to the ES module `three.module.js` the tests import. The result was two module instances of the single installed `three@0.170.0`.
- **Development browser:** no warning. Checked across two 10-cycle HQ runs on the Vite dev server, by watching console messages.
- **Production browser:** no warning at 7 viewports, the HQ at 3 viewports and the fallback. The production bundle contains one Three.js copy: the "Multiple instances" string and the `WebGLRenderer` class appear only in the `three-*.js` chunk.
- **Correction:** `vitest.config.ts` adds `resolve.mainFields: ['module', 'jsnext:main', 'jsnext', 'main']` and `test.server.deps.inline: ['@react-three/fiber', '@react-three/drei']`, so tests resolve fiber the way the browser builds do. The warning is not suppressed: the duplicate module is gone. The full city suite passes (145/145) with 0 warning lines.

### Housekeeping — `frontend/domain/src/api/social.ts`

This file is not unwired. It is:
- exported by `domain/src/api/index.ts`;
- consumed by `web/src/lib/api/runtime.ts` (`getSocialService`) and `web/src/lib/social-source.ts` (`socialQueries`);
- tested by `domain/tests/social.test.ts`.

It is required by the API-mode social, messaging and privacy views, and is neither redundant nor unfinished. No change was made.

Like the rest of the integration layer, it is untracked in Git (`??`). That covers 180 frontend files, including `domain/src/api/*`, `city/src/app/query.tsx` and these reports. A commit without them would break both apps.

### Verification executed

Data modes were set explicitly to mock before each command.

| Check | Result |
|---|---|
| `pnpm --filter @grooveli/web typecheck` / `@grooveli/city typecheck` | exit 0 / exit 0 |
| ESLint on the changed web files (`app-shell.tsx`, `(public)/layout.tsx`) and city files (`ContactShadows.tsx`, `Furniture.tsx`, `HqOffice.tsx`, `AiCenter.tsx`, `Apartment.tsx`, `Props.tsx`, `vitest.config.ts`) | exit 0 |
| `city: npx vitest run` (affected by the config change) | 21 files, 145 passed; 0 "Multiple instances" lines |
| `web: npx vitest run tests/components.test.tsx` | 10 passed |
| `pnpm --filter @grooveli/city build` (mock) | exit 0, private-marker bundle check passed |
| `pnpm --filter @grooveli/web build` (mock), then `city:copy` | exit 0 |
| Playwright journeys affected by the changes: J2 (pipeline), J3, J4 (apartment interior), J7 @mobile (drawer) | 4 passed (J7's desktop run skips itself, by design) |
| Responsive/a11y audit, web (132 checks) | Before: 6 overflow failures. After: 0. No unnamed controls or unlabelled inputs. |
| Responsive audit, city (7 viewports + HQ + fallback) | No page overflow, unnamed controls or obscured controls. HQ panels keep focus and close on Escape. |

### Not changed (documented)

- **Mobile LCP on `/login` and `/signup`:** about 3.1–3.7s in the throttled lab profile, because the content renders only after JavaScript runs. Fixing it means restructuring the sign-in pages, which is out of scope given the approved authentication behaviour.
- **Throttled-lab mobile LCP on authenticated app routes:** about 2.2–2.8s. No specific, measurable cause was isolated, so no speculative change was made.
- **Public header links (23px tall) and table sort buttons (18px):** both meet the WCAG 2.5.8 spacing exception. "Try the 3D city" sits inside a sentence (inline exception).
- **Duplicate `_rsc` prefetch requests in the first audit:** a measurement artefact. The sign-in redirect and the audit's second navigation each started prefetches; a single navigation makes one request per route.

## Remaining risks

- BroadcastChannel cannot coordinate standalone city development ports; direct session revalidation remains required.
- Browser verification and production-origin cookie behaviour remain owner-gated.
- Backend authorization remains authoritative; frontend cache gating is not authorization.

## Release recommendation

**Conditionally ready for owner final verification**, with the HIGH cross-tab, private-401 and two-phase logout implementation verified by 44 web auth tests and 8 city auth tests (2026-12-03). The 8 simulated multi-tab browser scenarios passed 8/8 against the API production build (2026-12-03). Assignment 06 (2026-12-03):
- fixed a measured city GPU-memory leak on interior visits;
- fixed the mobile drawer keyboard defect;
- fixed three overflow defects and the lab CLS regressions;
- resolved ENG-001 as test-only.

Release still requires:
- the integration layer to be committed (it is currently untracked);
- owner FPS, frame-time and memory measurements on real desktop and mobile hardware;
- field Core Web Vitals (INP has no lab substitute);
- manual screen-reader and contrast checks;
- hosted deployment.

Comprehensive browser execution and full regressions remain deferred. Production readiness is not claimed.
