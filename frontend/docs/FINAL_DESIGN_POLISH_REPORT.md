# Assignment 10: Final frontend design and visual polish

Status: **Assignment 10 conditionally accepted; Assignment 10.1 finishing touches complete (section 12). Awaiting owner review.** Nothing has been committed, pushed, merged or deployed.

## 1. Initial state

- Branch `Frontend-elsuraj`, HEAD `c79d2c3`.
- Eight files were already modified by Assignment 09. All are preserved unchanged:
  - `docs/integration/AUTH_VERIFICATION_HARDENING.md`
  - `docs/integration/RELEASE_CHECKLIST.md`
  - `domain/tests/proxy.test.ts`
  - `e2e/tests/api-auth-verification.spec.ts`
  - `web/src/components/auth/auth-forms.tsx`
  - `web/src/components/auth/email-verification.tsx`
  - `web/src/lib/auth/api-auth.tsx`
  - `web/tests/auth-verification.test.tsx`
- References are in `refeerences/` (that is the folder's real spelling):
  - `city-day-original.jpeg` and `city-night-original.jpeg` were the primary references.
  - `ui-concept-board-01.png` and `-02.png` were used only for layout hierarchy. Their purple, mascot-led, gamified styling conflicts with the brief's "no generic gaming aesthetic" and was not adopted.
- **Design system:** shared tokens in `domain/src/tokens.css` (navy, cyan, violet; light and dark), web CSS in `web/src/app/globals.css`, and primitives in `web/src/components/ui/primitives.tsx`. The city uses the same tokens plus a HUD layer in `city/src/styles.css`. This system was coherent and was kept. No competing system was introduced.

## 2. Method

- **Environment:** mock-mode dev servers only, with `NEXT_PUBLIC_DATA_MODE=mock` and `VITE_DATA_MODE=mock` set explicitly and `API_PROXY_TARGET` removed. No hosted backend, no live mutations, no emails.
- **Browser:** headless Chromium driven by scratchpad scripts (outside the repository). The city was rendered with SwiftShader WebGL.
- **Screenshots:**
  - Before: 32 images (24 web, 5 city).
  - After: 21 images for the changed screens.
  - Overflow sweep: 7 routes × 6 widths (320, 375, 768, 1024, 1440 and 1920 px), run before and twice after. Every run passed 42 of 42.
- **Screenshot location:** the session scratchpad at `C:\Users\El-suraj\AppData\Local\Temp\claude\s\838723083446\scratchpad\shots\` (`before\`, `after\`, `after2\`). They are temporary and are **not** in tracked source. Capture scripts: `shots.mjs` and `city-shots.mjs` in the same scratchpad.
- **Screens captured:**
  - public: landing, opportunities, companies, sign-in, sign-up, forgot password;
  - candidate: dashboard, jobs, applications, missions, onboarding, account;
  - organisation: home, applicant pipeline, people, payroll, engagement, analytics;
  - city: day and night at 1440, 375 portrait, 844×390 landscape, Kestrel Systems HQ interior.

## 3. Findings and decisions

| # | Finding (before) | Decision |
| --- | --- | --- |
| F1 | Public header at 375 px: six section links wrap into three or four lines (about 150 px) before any content | Fix (UI-1002, UI-1009) |
| F2 | Organisation topbar at 375 px wraps into four rows (about 180 px); the area label repeats the org switcher and the role repeats the role badge | Fix (UI-1005, UI-1009) |
| F3 | Active sidebar item uses a violet-to-cyan gradient, which is decorative and doesn't match the flat cyan accents of the city HUD | Fix (UI-1001, UI-1012) |
| F4 | Sign-in persona cards: six solid primary buttons compete with each other, "Continue as hr manager" is mis-cased, and button heights vary by description length | Fix (UI-1003) |
| F5 | Busy buttons show a ⏳ emoji | Fix: CSS spinner (UI-1001, UI-1010) |
| F6 | Wizard step heading, focused programmatically for screen readers, shows a large input-like focus ring | Fix (UI-1003, UI-1011) |
| F7 | Native file picker ("Choose File") is unstyled in onboarding and CV | Fix (UI-1001, UI-1003) |
| F8 | Missions card: progress bar touches the description above it (block-flow cards) | Fix (UI-1004) |
| F9 | Inline links use heavy default underlines, which look busy in job and opportunity lists | Refine without removing underlines (UI-1001, UI-1011) |
| F10 | City demo disclosure ("Demo city · synthetic data …") is 75%-opacity grey text directly on the scene, hard to read on day tiles and HQ floors | Fix (UI-1007, UI-1011) |
| F11 | HQ caption "Choose a place to visit" floats with no backing on a light floor | Fix (UI-1008, UI-1011) |
| F12 | Short desktop windows (844×390): the identity card takes about a quarter of the height | Fix: compact at max-height 480 px (UI-1009) |
| F13 | Landing hero's right half is empty at 1440 px | **Not changed.** See section 7 |
| F14 | City scene, materials, lighting, districts and HUD already closely match both references (from earlier reconstruction work) | **Preserved.** No scene changes |

## 4. Improvements by workstream

**UI-1001 Design system** (`globals.css`, `primitives.tsx`)
- **Links:** 1 px underline offset by 0.2 em, thickening to 2 px on hover. Links stay underlined, so they are not distinguished by colour alone.
- **Spinner:** new `.btn-spinner` replaces the ⏳ emoji in `Button` when `pending`. `disabled` and `aria-busy` behave exactly as before. Under reduced motion the global rule stops the spin, leaving a static ring.
- **File picker:** `input[type=file]::file-selector-button` now matches the default button (border, radius, weight, hover border).
- **Progress spacing:** `.card > p + .progress` gets a 10 px top margin. This fixes block-flow cards in missions, the api-career missions view and similar cards. Flex stacks keep using their gap.

**UI-1002 Landing and public pages**
- **Mobile header:** at ≤720 px the section nav becomes a single scrollable row below the brand and actions, with a right-edge fade as a scroll hint. Padding keeps focus outlines inside the scroll box. Assignment 10.1 added end padding, scroll padding and fade removal during keyboard focus (section 12.3). The header drops from about 150 px to 120 px at 320–414 px (three rows: brand, actions, one nav row) and 86 px at about 420–720 px (actions beside the brand). *Corrected in Assignment 11: this line previously said "about 85 px at 375 px"; measurement on the production build shows 120 px at 375 px.*
- **Content:** no new marketing claims, statistics, testimonials or partners.

**UI-1003 Auth and onboarding** (visual only; no auth logic, tokens, sessions or API touched)
- **Persona cards:** outline buttons labelled "Continue as {name}" (for example "Continue as Daniel Mensah"), pinned to the card foot so they align. The `persona-*` test ids are unchanged.
- **Programmatic focus:** `[tabindex='-1']:focus { outline: none }`. In this app only the wizard step heading uses `tabIndex={-1}`. It still receives focus and is announced, but no longer looks like a focused input. Interactive controls keep their focus ring.
- **File picker:** styled through UI-1001.
- **08D and 09 work:** email-verification components untouched.

**UI-1004 Candidate experience**
- **Missions:** the progress bar spacing is fixed.
- **Navigation:** the cyan active marker (UI-1005) applies here too.
- **Data:** no figures, XP or recommendations changed.

**UI-1005 Organisation workspace** (`app-shell.tsx`, `globals.css`)
- **Active sidebar item:** flat cyan tint, a 3 px cyan inset bar and semibold text.
- **Topbar at ≤900 px:**
  - the area label (`.topbar-area`) and the role suffix in the account button (`.topbar-role`) are hidden visually. In Assignment 10.1 they were changed from `display: none` to visually hidden, so assistive technology still announces them (section 12.3);
  - the org switcher, role badge and demo badge remain, so no information is lost;
  - the topbar drops from four rows to three at 375 px.
- **Unchanged:** permissions, organisation context, plan gating and the mobile drawer behaviour.

**UI-1006 Module consistency**
- **No module-specific changes.** The shared changes (links, active nav, spinner, file input, topbar) apply across recruitment, HR, payroll, engagement, analytics, social, notifications and settings.
- **Already consistent:** payroll, pipeline and analytics screenshots showed consistent tables, stat cards, notices and charts.

**UI-1007 City exterior** (`city/src/styles.css`, CSS only)
- **Demo disclosure:** now sits on a 72% navy pill with light text, full opacity and `pointer-events: none`. It reads clearly on day, night and interior scenes.
- **Scene:** composition, materials, lighting, roads, districts, signage, camera and navigation are unchanged.

**UI-1008 Interiors**
- **Station caption:** the HQ and room caption (`.station-hint`) uses the same backing as the station groups.
- **Unchanged:** interactions, access restrictions and the local `ContactShadows` disposal fix.

**UI-1009 Responsive**
- **Header and topbar:** F1 and F2 fixes above.
- **Short windows:** compact city identity card when height is ≤480 px. Touch devices keep their existing `has-touch-ui` layouts, which this does not affect.
- **Earlier fixes kept:** the mobile nav drawer and city toolbar fixes.
- **Overflow:** 42 of 42 route and width combinations show no horizontal page overflow, before and after.

**UI-1010 Motion**
- **Spinner:** the only new motion. Under reduced motion the global rule stops it.
- **Dependencies:** no new animation library.

**UI-1011 Visual accessibility** (reported, not certified)
- **Improved:**
  - city disclosure and HQ caption contrast;
  - link underlines kept;
  - focus rings unchanged on all controls.
- **Not measured:** no contrast ratios were computed and no screen-reader pass was made. **No WCAG compliance is claimed.**

**UI-1012 Web and city consistency**
- **Shared accent:** the web active-nav marker now uses the same flat cyan accent as the city HUD pills and dots.
- **Shared surface:** city captions use the same navy backing as other HUD surfaces.

## 5. Before and after references (scratchpad, not tracked)

| Change | Before | After |
| --- | --- | --- |
| Public mobile header | `shots/before/landing-375.png` | `shots/after/landing-375.png`, `shots/after2/landing-375-header.png` |
| Org mobile topbar | `shots/before/org-home-375.png` | `shots/after/org-home-375.png` |
| Active nav marker | `shots/before/cand-missions-1440.png` | `shots/after/cand-missions-1440.png` |
| Persona cards | `shots/before/login-1440.png` | `shots/after/login-1440.png` |
| Wizard focus, file picker | `shots/before/cand-onboarding-1440.png` | `shots/after/cand-onboarding-1440.png` |
| Missions progress spacing | `shots/before/cand-missions-1440.png` | `shots/after/cand-missions-1440.png` |
| City disclosure (day, night) | `shots/before/city-day-1440.png`, `city-night-1440.png` | `shots/after/city-day-1440.png`, `city-night-1440.png` |
| HQ caption and disclosure | `shots/before/city-hq-1440.png` | `shots/after/city-hq-1440.png` |
| Short landscape window | `shots/before/city-landscape-844.png` | `shots/after/city-landscape-844.png` |

## 6. Files modified in Assignment 10

| File | Change |
| --- | --- |
| `web/src/app/globals.css` | Link underline, spinner, active nav, topbar compaction, mobile public nav, programmatic-focus rule, file picker, progress spacing |
| `web/src/components/ui/primitives.tsx` | `Button` pending indicator: emoji replaced by `.btn-spinner` (1 line) |
| `web/src/components/shell/app-shell.tsx` | `topbar-area` class; role suffix wrapped in `topbar-role` |
| `web/src/app/(public)/login/page.tsx` | Persona buttons: outline variant, name label, aligned to card foot |
| `city/src/styles.css` | Disclosure backing, station caption backing, short-window identity card |
| `docs/FINAL_DESIGN_POLISH_REPORT.md` | This report (new) |

No dependencies, backend, database, API contracts, auth logic, fixtures or tests were changed.

## 7. Deliberately unchanged, and recommendations

- **Landing hero visual (F13):** resolved in Assignment 10.1 with an owner-approved screenshot of the city (section 12.1).
- **Emoji icons in nav, cards and HUD:**
  - They are consistent across the app, and replacing them would need an icon set: either a new dependency or a broad refactor. Reported only.
- **3D scene:**
  - Already reconstructed against both references. No visual gap justified scene changes or extra rendering cost.
  - The flat roof slabs at the bottom of the frame at night are an existing look and were not changed.
- **Charts:** "Hires vs exits" was a frontend mapping defect, fixed in Assignment 10.1 (section 12.2).
- **Stat-card grids:**
  - Five cards on a six-column auto-fill grid leave an empty column at 1440 px. Changing the global grid (`auto-fill` to `auto-fit`) would stretch single-item grids elsewhere, so it was left alone.
- **Development indicator:**
  - The Next.js "N" badge in screenshots appears only in development and does not ship.

## 8. Commands and results

All run with mock variables set explicitly and `API_PROXY_TARGET` removed.

| Command | Result |
| --- | --- |
| `web`: `pnpm exec tsc --noEmit` | exit 0 |
| `web`: `pnpm exec eslint` on the 3 changed TSX files | exit 0 |
| `web`: `pnpm exec vitest run` on `components`, `auth`, `auth-verification`, `api-mode` and `organization` tests | 5 files, **112/112 passed** |
| `city`: `pnpm exec tsc -p tsconfig.json --noEmit` | exit 0 |
| `city`: `pnpm exec vitest run tests/app.test.tsx` (asserts `.station-hint` text) | **13/13 passed** |
| Overflow sweep, 7 routes × 6 widths | 42/42 no overflow, before and after |

- No production build was run, so `web/next-env.d.ts` was not regenerated and needed no restore.
- The full regression suite was not run; it belongs to Assignment 11.

## 9. Performance observations

- **Web:** CSS-only additions of about 85 lines; no new assets or JavaScript. The only new animation is the pending spinner.
- **City:** the changes touch DOM overlay CSS only (no scene, materials, lights or geometry), so WebGL work is unchanged by construction.
- **City render metrics (after):** dev-mode SwiftShader, high quality.

  | Scene | Size | Draw calls | Triangles | Geometries | Textures |
  | --- | --- | --- | --- | --- | --- |
  | Day | 1440×900 | 605 | 446,904 | 485 | 69 |
  | Night | 1440×900 | 604 | 444,738 | 490 | 85 |
  | Day | 375×812 | 345 | 410,068 | 391 | 42 |
  | Landscape | 844×390 | 463 | 413,202 | 458 | 56 |
  | HQ | 1440×900 | 656 | 592,990 | 877 | 94 |

- **No baseline comparison:** the "before" capture script read the wrong field, so no before/after metric comparison is claimed. Compare against `PERFORMANCE_VERIFICATION.md` if needed.
- **Devices:** no physical-device or FPS claims are made.

## 10. Remaining limitations

- Screenshots are from headless desktop Chromium with emulated viewports. Real-device touch, Safari and Firefox were not checked.
- The owner's visual review is pending, including dark colour scheme, 1920 px screenshots (overflow-checked only) and the API-mode account menu.
- Screen reader, contrast measurement and reduced-motion checks on real devices are still owner items (see `RELEASE_CHECKLIST.md`).
- Backend dependencies are unchanged from Assignment 09 (`AUTH_VERIFICATION_HARDENING.md`).

## 11. Final git status

Superseded by section 12.7.

## 12. Assignment 10.1: final visual finishing touches

Scope: the landing hero image, the "Hires vs exits" chart, and focused accessibility checks of the Assignment 10 changes. The emoji icon system is unchanged (no icon library, no refactor). No backend, new features, commits, pushes or deployments.

Environment:
- mock production build of web (`next build` then `next start` on :3000) and the city dev server (:3001), both mock;
- `NEXT_PUBLIC_DATA_MODE=mock` and `VITE_DATA_MODE=mock` set explicitly; `API_PROXY_TARGET` removed;
- headless Chromium. Scripts and screenshots are in the session scratchpad, not the repository.

### 12.1 Landing page hero

**Selection.**
- I reviewed the existing day and night screenshots and captured four new 1600×1200 frames: day and night, at default zoom and zoomed out two steps.
- The capture browser received an injected style tag hiding `#city-hud`, Vite's error overlay and the scene-transition layer. This hid the identity card, round buttons, prompts, location and legend pills and the demo footer. No runtime code changed, and in-world district labels remained.
- I made three 4:3 crops (`option-1-day-districts`, `option-2-night-districts`, `option-3-day-plaza`) and presented them as a contact sheet.
- **The owner approved Option 1: day districts.** It is centred on the plaza and shows five district labels, the Kestrel, Grooveli and Global Markets billboards, the Careers/Jobs sign and the Today's Top Jobs board.
- Only real implemented architecture appears. No stock or invented imagery was used.

**Asset.**
- `web/public/images/grooveli-city-day.webp`: 1240×930, WebP quality 85, **150 KB (153,812 bytes)**, at the low end of the 150–250 KB target.
- Encoded with Pillow, an existing system tool; no project dependency was added.
- The source was a lossless 1240×930 PNG crop. Quality 85 was the lowest setting that kept the small sign text crisp at 2× display density. Lower settings saved about 20–50 KB but softened the signs.

**Integration** (`web/src/app/(public)/page.tsx`, `globals.css`):
- `next/image` with the default Next optimiser (sharp 0.35.5 is already installed).
- Explicit `width={1240}` and `height={930}` reserve space; CSS keeps `height: auto`.
- `priority`, because the image is the above-the-fold LCP element on desktop. Not lazy-loaded.
- `sizes="(min-width: 960px) 540px, (min-width: 600px) 560px, calc(100vw - 32px)"`.
- New `.hero-layout` grid: copy and image side by side from 960 px (`1fr` and `0.9fr`); below that the image stacks after the stats, capped at 560 px.
- `.hero-visual` styling: 16 px radius, a faint cyan border to match the city HUD, one soft shadow and a navy placeholder background.
- Alt text: "Grooveli City by day: the central plaza surrounded by district buildings, company billboards and a jobs board."
- Caption: "Grooveli City, captured from the demo build." This is truthful in both mock and API modes, because the frame shows demo content.
- Landing copy, branding, the demo badge, stats and all three calls to action are unchanged.
- **Three.js is not loaded on the landing page:** 0 of 30–33 loaded scripts contain `WebGLRenderer`, `THREE.REVISION` or `three.module`. Route size is 6.97 kB, with 195 kB first-load JS.

**Delivered variants** (from `_next/image`):

| Viewport | Variant | Bytes | Rendered size | Top |
| --- | --- | --- | --- | --- |
| 1440 and 1920 | `w=640`, q 75 | 46 KB | 536×403 | 120 px |
| 768 | `w=1200` | 90 KB | 560×421 | 581 px |
| 375 @2× | `w=750` | 55 KB | 343×258 | 741 px (mostly below the fold of 812) |

**Lab measurements** (same machine and harness; cold context per run; mobile emulated at 375×812, 2× DPR, 4× CPU throttle; no network throttling):

| Profile | Before: LCP element, LCP, CLS | After: LCP element, LCP, CLS |
| --- | --- | --- |
| Desktop 1440 (3 runs) | `h1` text, 188–232 ms, 0 | hero image, **260–320 ms warm**; 1,192 ms on the first-ever request, 0 |
| Wide 1920 | `h1`, 184 ms, 0 | hero image, 324 ms, 0 |
| Tablet 768 | `p`, 184 ms, 0 | hero image, 392 ms, 0 |
| Mobile 375 (3 runs) | `p`, 1,208–1,320 ms, 0 | `p`, 1,680–1,788 ms, 0 |

Notes:
- **CLS stays 0** on every profile; the reserved dimensions work as intended.
- **First-ever desktop load (1,192 ms):** this is Next's on-demand optimisation of a new variant before it is cached in `.next/cache/images`. Warm loads are 260–320 ms. Hosting platforms cache optimised variants similarly; this was not verified on the deployment.
- **Desktop LCP:** moves from about 0.2 s (text) to about 0.3 s (image, warm), which is well within "good".
- **Mobile FCP/LCP is inconclusive on this machine.** Repeated runs of the same build measured 944–1,908 ms for `/` and 796–1,024 ms for the unchanged `/about`. Blocking every `_next/image` request did not reduce `/` FCP (1,752–2,428 ms blocked against 1,796–2,052 ms loading), so the image download is not the cause. A small cost from the `next/image` client code cannot be ruled out without a field or trace comparison. Treat the mobile row as noisy lab data.
- **Bytes:** the page adds 46–90 KB of image depending on viewport.
- **Devices:** no physical-device measurement was made.

Screenshots (scratchpad):
- before: `shots/hero-before/landing-{desktop-1440,mobile-375,tablet-768,wide-1920}.png` and `-full.png`;
- after: `shots/hero-after/` (same names);
- candidates: `shots/hero-candidates/` (raw captures, three crops, `contact-sheet.png`).

### 12.2 "Hires vs exits" chart

- **Diagnosis: frontend data-mapping defect.**
  - The fixture (`WORKFORCE_HISTORY` in `domain/src/fixtures/social.ts`) has separate `hires` and `exits` for each month.
  - `org/analytics/page.tsx` passed a single series, `value: h.hires - h.exits` ("Hires minus exits by month"), so the card titled "Hires vs exits" could not show either figure.
  - A month with more exits than hires would also have produced a negative `<rect>` height, which SVG does not draw.
  - The existing unused `.chart .bar-alt` style suggests a second series was intended.
  - The source data is complete; the defect is not in the source data or the backend.
  - This chart exists only in mock mode. API-mode analytics (`ApiAnalyticsPage`) has no hires-and-exits chart, so there is no backend dependency here.
- **Fix: smallest compatible change.**
  - `Datum` gains an optional `value2`.
  - `BarChart` gains an optional `series={[name1, name2]}` (vertical charts only). When given, it draws paired bars (`.bar` and the existing `.bar-alt`) with a small legend, an accessible name listing both values per month, and a two-column data table.
  - Without `series`, output is unchanged for the 30 existing call sites.
  - The analytics page now passes `series={['Hires', 'Exits']}` with `value: hires, value2: exits`.
- **Presentation:** months with zero exits (July and October for Kestrel) show no exit bar. The data table shows `0`, which is truthful.
- **Coverage:**
  - `tests/components.test.tsx`: paired output (2+2 rects, accessible name, Hires/Exits columns, row values) and an unchanged single-series output.
  - `tests/mock-org-pages.test.tsx`: the analytics page renders Kestrel's June figures as "Hires 2, Exits 1" (previously a net bar of 1).
- **Screenshot:** `shots/after-10-1/org-analytics-1440.png` (before: `shots/before/org-analytics-1440.png`).

### 12.3 Accessibility checks of the Assignment 10 changes

30 checks passed (`a11y-checks.mjs`, mock production build). Two real defects were found and fixed.

| Area | Result |
| --- | --- |
| Mobile public nav: keyboard | All 6 links reachable by Tab, each focused link fully in view, visible focus outline not clipped. **Fixed (defect 1):** at 375 px Chrome left the last link ("Help") 20 px outside the scroll box, with its visible part under the fade. Added `padding-inline-end: 33px`, `scroll-padding-inline: 5px 33px`, and removal of the fade while a link has `:focus-visible`. |
| Mobile public nav: touch | Raw touch drag scrolls to the end (277/277); the last link is tappable at the scroll end; a link partly under the fade is clickable inside the faded strip (opened `/social`). The fade (CSS `mask-image`) is present without keyboard focus and does not intercept hit-testing. |
| Hidden topbar information | **Fixed (defect 2):** Assignment 10 used `display: none`, which removed the area label ("Candidate workspace", "Kestrel Systems workspace") and role suffix from the accessibility tree. On the candidate topbar this left "Candidate" unexposed on phones. Both now use the visually-hidden pattern, are absent visually at 375 px and present in the accessibility snapshot. The account button still announces "· Candidate" or "· Organisation admin". The org switcher and role badge stay visible. |
| Onboarding heading | After Continue, focus moves to the new `h2` ("Step 2 of 6…"), which is `tabindex="-1"` (not a tab stop) and shows no ring. The next Tab reaches an input with the normal focus ring. |
| Loading spinner | `animation btn-spin 0.7s infinite` normally; under `prefers-reduced-motion: reduce` the global rule reduces it to 0.01 ms, leaving a static 13.5 px ring. Loading feedback is unchanged: the busy button keeps `disabled`, `aria-busy="true"` and its text label, and the spinner is `aria-hidden`. |
| City overlay contrast | Composited over worst-case scenes. **Demo disclosure** `#dbe4f5` on 72 % navy: 5.80:1 (white), 6.59:1 (light floor), 13.77:1 (night). **HQ caption** `#e8eefc` on 74 % navy: 7.38:1, 8.30:1, 15.89:1. All meet 4.5:1 for small text. The `simulated` tag inside the disclosure keeps its existing amber-on-dark styling. |
| Hero image | Single image with descriptive alt text and a visible caption; calls to action visible and unchanged. |

Notes:
- **Harness artefacts, not product defects:**
  - Playwright's `locator.tap()` mis-targets a partly clipped link.
  - A raw CDP swipe leaves Chromium's gesture detector mid-gesture, which swallows the next synthetic tap. Both were worked around in the script and documented there.
- **Scope:** this was not a platform-wide audit. No screen-reader or physical-device test was made, and no WCAG compliance is claimed.

### 12.4 Files changed in Assignment 10.1

| File | Change |
| --- | --- |
| `web/public/images/grooveli-city-day.webp` | **New** approved hero asset (150 KB) |
| `web/src/app/(public)/page.tsx` | `next/image` hero figure inside a `.hero-layout` wrapper; copy unchanged |
| `web/src/app/globals.css` | `.hero-layout` and `.hero-visual`; chart legend swatches; mobile nav end padding, scroll padding and focus fade removal; visually-hidden topbar label and role |
| `web/src/components/ui/widgets.tsx` | `Datum.value2`; optional paired `series` in `BarChart` and its data table |
| `web/src/app/org/analytics/page.tsx` | Hires and exits as two series |
| `web/tests/components.test.tsx` | 2 BarChart tests |
| `web/tests/mock-org-pages.test.tsx` | 1 analytics chart test |
| `docs/FINAL_DESIGN_POLISH_REPORT.md` | This section |

### 12.5 Commands and results

| Command | Result |
| --- | --- |
| `web`: `pnpm exec tsc --noEmit` | exit 0 |
| `web`: `pnpm exec eslint` on the landing page, widgets, analytics page and both test files | exit 0 |
| `web`: `vitest run` on `components`, `mock-org-pages`, `engagement` and `auth` tests (every suite that renders charts) | 4 files, **73/73 passed** |
| `web`: `next build` (mock), twice: baseline, then after changes | exit 0 both times; `/` 6.97 kB, 195 kB first-load JS |
| Overflow sweep, 7 routes × 6 widths (320–1920 px) | **42/42** no horizontal overflow |
| Accessibility checks (section 12.3) | **30/30** passed |
| Landing lab measurement (section 12.1) | Before and after recorded |

- `web/next-env.d.ts` was not modified: only mock builds into `.next` ran.
- The full regression suite was not run; it belongs to Assignment 11.

### 12.6 Remaining limitations

- Mobile lab timings are noisy on this machine. No field LCP, INP or CLS exists before deployment.
- The first request for each new image variant pays Next's optimisation cost until cached; deployment caching was not verified.
- The hero shows demo content (district events, synthetic jobs board). The caption says so; if the owner later wants a live-mode-specific image, that is a new asset decision.
- Real-device touch, Safari and Firefox were not checked; `:has()` (used for the focus fade removal) needs Safari 15.4+ or Firefox 121+. Older browsers simply keep the fade.
- The emoji icon system is deliberately unchanged, as instructed.

### 12.7 Final git status

```
 M city/src/styles.css                                  (A10)
 M docs/integration/AUTH_VERIFICATION_HARDENING.md      (A09, preserved)
 M docs/integration/RELEASE_CHECKLIST.md                (A09, preserved)
 M domain/tests/proxy.test.ts                           (A09, preserved)
 M e2e/tests/api-auth-verification.spec.ts              (A09, preserved)
 M web/src/app/(public)/login/page.tsx                  (A10)
 M web/src/app/(public)/page.tsx                        (A10.1)
 M web/src/app/globals.css                              (A10, A10.1)
 M web/src/app/org/analytics/page.tsx                   (A10.1)
 M web/src/components/auth/auth-forms.tsx               (A09, preserved)
 M web/src/components/auth/email-verification.tsx       (A09, preserved)
 M web/src/components/shell/app-shell.tsx               (A10)
 M web/src/components/ui/primitives.tsx                 (A10)
 M web/src/components/ui/widgets.tsx                    (A10.1)
 M web/src/lib/auth/api-auth.tsx                        (A09, preserved)
 M web/tests/auth-verification.test.tsx                 (A09, preserved)
 M web/tests/components.test.tsx                        (A10.1)
 M web/tests/mock-org-pages.test.tsx                    (A10.1)
?? docs/FINAL_DESIGN_POLISH_REPORT.md                   (A10, A10.1)
?? web/public/images/grooveli-city-day.webp             (A10.1, intentional asset)
```

`web/public/city` (the copied city build) remains git-ignored. No build output, environment file or screenshot is in the working tree.
