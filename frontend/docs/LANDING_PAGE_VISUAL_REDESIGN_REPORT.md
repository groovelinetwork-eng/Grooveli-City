# Grooveli City: Landing Page Visual Redesign Report (Assignment G06.2)

Date: 2026-12-11 · Scope: `frontend/` only · Status: implemented and verified with controlled fixtures. **Not committed, pushed or deployed.** Waiting for owner review. G07 has not been started.

This pass changes the public landing page (`/`) and the shared site header and footer. It does not change any game rules, game services, the accepted Games Arena, professional dashboards, the email request timeout, backend source, schemas or `packages/`. No hosted backend was contacted and no email was sent.

## 1. Initial repository state

| Item | Value |
|---|---|
| Branch | `Frontend-elsuraj` |
| HEAD | `6eafbcd` (feat(games): integration support for the frontend proxy). Unchanged. |
| Working tree | G02–G06.1 games work uncommitted. The owner's `README.md` change and the untracked `EMAIL_DELIVERY_DIAGNOSTIC_REPORT.md` are preserved and unmodified. |
| Source videos | `refeerences/videos/GRV BG 001/002/003.mp4`. Untracked, read only, never modified or copied into tracked paths. |
| Landing page before | Light theme, a two-column hero with the static city screenshot, then the ecosystem cards. No video. |
| Header before | Logo, then a navigation row that scrolled sideways at 720 px and below, then the account buttons. On phones the signed-out buttons ("Enter the city · Sign in · Get started") wrapped to a second row. |
| Test baseline | Web 418 · Domain 250 (+5 skipped) · City 157 · controlled API Playwright 49 |
| Baseline evidence | `frontend/e2e/visual/out/g062-landing/baseline/` (screenshots, `measure-before.json`, `routesize-before.txt`) |

## 2. Assessment

- The old landing page did not match the approved cinematic references: it had no full-bleed hero, no video, no dark theme and no "Explore your world" cards.
- **Header layout shift (confirmed and measured).** For signed-in phone visitors CLS was 0.17 at 390 px and 0.158 at 375 px. The shift came entirely from the header. The same shift happened on every public page: `/opportunities` 0.17, `/games` 0.187 (0.17 of it from the header).
- The landing page loaded no 3D or city code before the redesign, and it still loads none.

## 3. Reference interpretation

The desktop and mobile reference images are approved *design direction*. They are not screenshots of the product. They were rebuilt in HTML and CSS, not pasted in as a background.

| Reference element | Implementation |
|---|---|
| Full-bleed cinematic city hero, night palette | Full-bleed hero using **real footage of the implemented city** (daytime; see §16) under a dark navy scrim and a violet glow. The copy column sits on the left with a strong scrim behind it. |
| "Welcome to / Grooveli City" + tagline + lead | Same structure. The copy states only what the product does; no claims were invented. |
| Primary and secondary hero buttons | "Enter the city" (primary, violet gradient) and "Browse opportunities" (outline). "Watch the Preview" was **not** copied: no preview exists, and the brief forbids decorative controls. |
| Stats row | The existing `HomeStats` (live counts in API mode, fixtures in mock mode). No invented numbers. |
| "Explore your world" four cards with artwork | The same four destinations (Careers, Companies, Community, Games). The artwork is crops of real city footage, because the generated building art was not supplied (§16). |
| Dark site chrome, logo left, nav, "Enter the city" | Transparent header over the hero on `/` only. Elsewhere the header keeps the existing navy bar. |
| Mobile: stacked hero, full-width buttons, menu icon | Static poster, full-width buttons, and a 44 px menu toggle that opens an accessible disclosure menu. |
| Closing CTA band | "Your city. Your next chapter." over a darkened city frame, with "Enter Grooveli City". |

The site's sentence case is kept ("Enter the city"), as is the existing copy for the districts and ecosystems.

## 4. Comparison (reference vs implementation)

| Area | Match | Deviation and why |
|---|---|---|
| Layout and hierarchy, desktop | Close: hero, then cards, then city, then how it works, then latest, then CTA | Two sections from the current page are kept: the city section and the latest jobs/events. They carry existing working links. |
| Palette | Navy `#080D1B`, panels `#111A2E`, violet `#7955F5`/`#A493FF` | The imagery is daytime, not night (§16) |
| Typography | Heavy 800 display h1, ruled eyebrows | Uses the existing system font stack; no font download was added |
| Cards | Four cards with image, icon, title, text and chevron; four columns at 1100 px and wider, two columns on tablet, image-left rows on phones | The images are real captures, not illustrated buildings |
| Mobile | Static poster hero, full-width actions, menu toggle | — |
| Secondary hero button | — | "Browse opportunities" replaces "Watch the Preview" (no preview exists) |

## 5. Architecture

- **`app/(public)/page.tsx`** (server component). Sections: hero, explore cards, city, how it works, `HomeLatest`, CTA. It imports **`app/(public)/landing.css`**, so the landing styles load only on `/`.
- **Scoped dark theme.** `.landing` re-points the existing `--g-*` tokens. Nested components such as `HomeStats`, `HomeLatest` and `DemoBadge` therefore inherit the dark theme without forking them. `html:has(.landing) body` darkens the page background behind the page only. Nothing global was themed dark.
- **`components/landing/hero-video.tsx`** (client). The pure `decideHeroVideo()` policy plus the `HeroVideo` component.
  - The server-rendered poster `<picture>` is always the first layer.
  - `<video>` sources are attached only when the policy allows playback.

  | Condition | Result |
  |---|---|
  | Narrower than 768 px | Static poster, no control, nothing requested |
  | `prefers-reduced-motion: reduce` | Poster plus a "Play video" control; nothing requested until pressed |
  | Data saver (`navigator.connection.saveData`) | Same as reduced motion |
  | The visitor paused earlier (`localStorage`) | Same as reduced motion |
  | Autoplay blocked | Poster plus "Play video" |
  | Load or decode error | The video element is removed, the poster stays, no control |
  | Off-screen or hidden tab | Paused (IntersectionObserver and `visibilitychange`), resumed when visible |

  - The video is `muted`, `playsInline`, `loop`, has no audio track, is `disablePictureInPicture` and `aria-hidden` (it is decorative), with `tabIndex=-1`.
  - The control is a real `<button>` with the label "Pause background video" or "Play background video". It comes after the hero actions in the tab order.
- **`components/shell/site-chrome.tsx`** (shared header and footer). See §9.
- **`components/enter-city-button.tsx`** gained optional `icon` and `trailing` props. The defaults keep every existing button unchanged.
- **`next.config.mjs`** sends `Cache-Control: public, max-age=31536000, immutable` for `/media/landing/*` and `/images/landing/*`. The file names are versioned (`-v1`).
- **No new runtime dependencies.** Next 15.5, React 19.

## 6. Video inventory

| Source (untracked, unmodified) | Duration | Resolution | Video | Audio | Size |
|---|---|---|---|---|---|
| GRV BG 001.mp4 | 37.57 s | 1758×822 | H.264 Main, 30 fps, 5.57 Mbps | AAC 48 kHz stereo | 26,979,229 B |
| GRV BG 002.mp4 | 18.45 s | 1760×816 | H.264, 30 fps, 3.35 Mbps | AAC | 8,147,955 B |
| GRV BG 003.mp4 | 17.83 s | 1764×810 | H.264, 30 fps, 5.12 Mbps | AAC | 11,164,148 B |

All three are static-camera, top-down, daytime screen recordings of the real implemented city:

- 001: wide plaza.
- 002: street with the Kestrel Systems and "Job Here" billboards.
- 003: close plaza with the Games Hub.

The recorded footage contains burned-in overlays: the "PLAZA" chip, the "GROOVELI PLAZA" label, the WASD hint, an "[E]" prompt in 001, and a mouse cursor.

**Production sequence:** 24.000 s, 576 frames, 1280×576, 24 fps, no audio.

| Segment | Source and time range | Processing |
|---|---|---|
| A | 001, 3–12 s | crop `1280:576:239:80` |
| B | 003, 3.5–11.5 s | `delogo` over the fixed cursor, then crop `1280:576:242:80` |
| C | 002, 6–15 s | crop `1280:576:240:120` |
| Loop tail | 001, 2–3 s | crossfades back into frame 0 |

- The crops remove the HUD chip, labels and hints.
- The cursor is outside segments A and C. In B it is covered by `delogo`, which leaves a faint smudge (§16).
- Transitions are 1 s `xfade` fades at 8, 15 and 23 s.
- **Loop seam check:** PSNR from the last frame to the first is 28.37 dB, against 29.73 dB between consecutive frames. The seam is as smooth as ordinary motion.

## 7. Encoding decisions

| File | Size | Settings | SSIM vs master |
|---|---|---|---|
| `grooveli-city-hero-v1.webm` (primary) | 2,276,637 B | VP9 2-pass, `-crf 32 -b:v 0 -row-mt 1 -tile-columns 2 -deadline good -cpu-used 1 -g 96`, `-an` | 0.989 |
| `grooveli-city-hero-v1.mp4` (fallback) | 2,154,100 B | x264 `-preset veryslow -crf 23 -profile:v high -level 4.0 -pix_fmt yuv420p -g 96 -movflags +faststart`, `-an` | 0.992 |

- Both files are inside the 2–4 MB target.
- Trial encodes were rejected because they softened the street and building detail: VP9 CRF 38 gave 1.65 MB (SSIM 0.986); x264 CRF 27 gave 1.39 MB (SSIM 0.987).
- A 4-second GOP (96 frames) keeps seeking and loop restarts cheap.
- `faststart` lets the MP4 start before it has fully downloaded.
- Browsers request only one format: the e2e test checks that Chromium loads only the WebM and never requests the MP4.
- The tools used were FFmpeg 8 (libvpx-vp9, libx264, libwebp). The original sources and intermediate master stay outside the repository.

## 8. Asset inventory

| File (`frontend/web/public/`) | Size | Source |
|---|---|---|
| `media/landing/grooveli-city-hero-v1.webm` | 2,276,637 B | §7 |
| `media/landing/grooveli-city-hero-v1.mp4` | 2,154,100 B | §7 |
| `images/landing/hero-poster-v1.webp` (1280×576, q76) | 76,054 B | Master frame 0. This is the same frame the video starts on, so there is no jump. |
| `images/landing/hero-poster-mobile-v1.webp` (560×660, q78) | 29,982 B | 003 at 8 s with `delogo`, portrait crop |
| `images/landing/card-careers-v1.webp` | 15,900 B | 001 at 10 s ("Today's Top Jobs" board) |
| `images/landing/card-companies-v1.webp` | 8,136 B | 002 at 8 s (Kestrel Systems billboard) |
| `images/landing/card-community-v1.webp` | 14,560 B | 003 at 8 s with `delogo` (people in the plaza) |
| `images/landing/card-games-v1.webp` | 16,748 B | 003 at 8 s (Games Hub) |
| `images/landing/cta-city-v1.webp` (1280×360, q66) | 46,370 B | Master frame 120 |
| `images/grooveli-city-day.webp` (existing) | 153,812 B | Reused in the city section, captioned "captured from the demo build" |

- New static weight: 4.43 MB of video (only one format is ever downloaded) and 208 KB of images.
- The reference concept images (`city-day-original.jpeg`, `city-night-original.jpeg`) were **not used**. They are concept art, and they show real stock tickers.

## 9. Header root cause and fix

**Root cause.**

1. Below about 720 px, "Enter the city · Sign in · Get started" did not fit beside the logo, so the header wrapped to an extra row.
2. When the session resolved for a signed-in visitor, those three buttons were replaced by "Enter the city · My Grooveli", which fits on one row. The header lost a row and the whole page moved up, giving a CLS of about 0.16–0.17.
3. Separately, the server render and the pending render showed the signed-out buttons, so signed-in visitors briefly saw "Sign in".

**Fix (shared header; applies to every public page).**

- **Three account states:** `pending`, `signed-out` and `signed-in`.
  - API mode: `loading` or `revalidating` counts as pending.
  - Mock mode: not yet hydrated counts as pending.
  - Pending renders no sign-in prompt. The bar keeps an empty, `aria-hidden` slot; the menu shows "Checking your account…" with `role="status"`.
- **Below 1200 px:** a fixed-height (60 px) one-row bar holding the logo, "Enter the city" and the menu toggle. Navigation and account actions move into a disclosure menu:
  - `aria-expanded` and `aria-controls` on the toggle;
  - opening it moves focus to the first link;
  - Escape closes it and returns focus to the toggle;
  - clicking outside, changing route, or widening past 1200 px closes it;
  - links are 48 px rows and account buttons are 44 px.
- **1200 px and wider:** the navigation is inline and the account actions sit in a **fixed-width (178 px) slot**. Swapping "Sign in · Get started" for "My Grooveli" can no longer change the layout.
- On `/` only, the header is transparent over the hero (`.site-header--landing`). Its height is unchanged, so the content does not move.

**Result.** Header shift is **exactly 0** at 320, 375, 390, 412, 768, 1024, 1440 and 1920 px, signed in and signed out, on `/`, `/opportunities` and `/games`: 48 combinations, asserted by e2e (`layout-shift.json`). The header height at first paint equals its settled height in every case.

## 10. Responsive verification

All checks were made in a lab with Playwright Chromium. **No physical devices were used.**

| Width | Checks |
|---|---|
| 320, 375, 390, 412 | No horizontal overflow; static poster; menu toggle at least 44 px; menu opens and closes by keyboard and pointer; full-width hero actions; card rows (icon hidden below 480 px) |
| 768, 1024 | Video hero; two-column cards; menu header; screenshots taken signed in and signed out |
| 1440, 1920 | Inline nav with the fixed account slot; four-column cards; video playing; full-page screenshot |

The pages `/`, `/opportunities` and `/games` were checked at every width above for overflow and header shift.

## 11. Accessibility

Verified, mostly by automated tests:

- **Landmarks and headings:** one `h1`, an ordered `h2` and `h3` structure, and named landmarks. The main nav is labelled "Main", and sections are labelled by their headings.
- **Keyboard order (e2e):**
  1. skip link;
  2. logo;
  3. the eight nav links;
  4. "Enter the city", "Sign in", "Get started";
  5. hero "Enter the city", "Browse opportunities", "Start your journey";
  6. "Pause background video".

  Every stop shows a visible focus outline. For the experience cards, the ring is drawn on the whole card using `:has(:focus-visible)`.
- **Decorative media:** the media are hidden from assistive technology (`aria-hidden`, empty `alt`). The real city screenshot has descriptive alt text and a caption.
- **Motion:**
  - reduced motion downloads no video and shows "Play video";
  - the pause control is a native button with a clear label;
  - the paused choice is remembered;
  - under `prefers-reduced-motion`, the site's existing global rule cuts every transition and animation to 0.01 ms, so the video fade-in and the card hover lift happen instantly, without movement.
- **Hero text contrast over moving footage (e2e, measured).** For every second of the 24 s video, and over the phone poster at 768, 390 and 320 px, the test hides the text, screenshots the background, and computes the worst-case WCAG contrast behind each text element.

  | Element | Minimum contrast |
  |---|---|
  | Eyebrow | 6.14 |
  | Title | 7.93 |
  | Tagline | 7.96 |
  | Lead | 5.69 |
  | Note | 8.82 |
  | Stats | 7.71 |

  The threshold is 4.5:1 (`hero-contrast.json`).

**Not claimed:** full WCAG conformance. No screen-reader session with NVDA, JAWS or VoiceOver was performed, and no physical-device or zoom/reflow audit beyond the 320 px width check.

## 12. Performance before and after (lab)

**Method.** Local production build (API mode, `next start`) with the backend mocked in the browser. Chromium, cache disabled, 3 runs per scenario, median reported. Mobile runs: 60 ms RTT, 9 Mbps down, CPU slowed 4×.

These are **lab numbers, not field data**. Their run-to-run spread is large: for example, `/games` LCP moved by about 400 ms between batches although its page code did not change. Treat LCP differences under about 400 ms as noise.

| Scenario | LCP before | LCP after | CLS before | CLS after | Header CLS before → after |
|---|---|---|---|---|---|
| Desktop `/`, signed out | 296 ms | 484 ms (runs 1428/484/256) | 0 | 0 | 0 → 0 |
| Desktop `/`, signed in | 332 ms | 304 ms | 0.001 | 0 | 0 → 0 |
| Mobile `/` 390, signed out | 1272 ms | 1608 ms (1076/1608/1652) | 0 | 0 | 0 → 0 |
| Mobile `/` 390, signed in | 1240 ms | 1388 ms | **0.17** | **0** | **0.17 → 0** |
| Mobile `/` 375, signed in | 1580 ms | 1604 ms | **0.158** | **0** | **0.158 → 0** |
| `/opportunities` mobile, signed in | 808 ms | 808 ms | **0.17** | **0** | **0.17 → 0** |
| `/games` mobile, signed in | 1076 ms | 1464 ms | **0.187** | **0.027** | **0.17 → 0** |

**Transfer on `/`.** Bytes are what loaded within 3.5 s of the load event.

| Scenario | JS | CSS | Images | Media | Total |
|---|---|---|---|---|---|
| Desktop, before | 347,018 | 16,673 | 47,102 | 0 | 443,006 |
| Desktop, after | 349,217 | 20,183 | 180,416 | 2,277,077 (WebM only) | 2,861,826 |
| Mobile 390, before | 306,340 | 5,395 | 56,880 | 0 | 391,107 |
| Mobile 390, after | 301,900 | 8,905 | 144,121 | **0** | 475,083 |

**Route bundles** (`app-build-manifest`, raw / gzip):

| Route | JS before | JS after | CSS before | CSS after |
|---|---|---|---|---|
| `/` | 724,795 / 212,136 B | 730,444 / 214,282 B | 18,956 / 4,929 B | 30,366 / 7,974 B (two files; `landing.css` loads only on `/`) |
| `/opportunities` | 806,291 / 237,983 B | 808,661 / 238,850 B | 18,956 / 4,929 B | 19,736 / 5,056 B |
| `/games` | 818,728 / 242,009 B | 821,071 / 242,855 B | 18,956 / 4,929 B | 19,736 / 5,056 B |

**Mobile LCP.** The phone LCP element is now the full-bleed hero poster, where it used to be the smaller city screenshot.

- The poster finishes downloading by about 0.3 s (`lcp-probe.mjs`).
- LCP is limited by **first paint on the 4× slowed CPU** (FCP 0.95–2.1 s, driven by JavaScript that is essentially unchanged: +2 KB gzip). The poster then paints about 150 ms after the heading.
- I set `decoding="sync"`, `fetchPriority="high"` and `loading="eager"` explicitly on the poster, because Next's `getImageProps` did not carry `priority` through to those attributes.
- The remaining difference is inside the lab spread.

**Desktop.** The WebM (2.28 MB) loads after the poster and does not affect LCP. No 3D, city or game code loads on `/`.

## 13. Test results

| Suite | Before | After | Notes |
|---|---|---|---|
| Web unit (vitest) | 418 | **433 passed** | +15 in `tests/landing.test.tsx`: the video policy, every `HeroVideo` path, header states, the menu keyboard behaviour, and page content. Six consecutive full runs passed. One earlier run reported a single failure that did not recur, and the run didn't record which test; noted as a possible intermittent pre-existing timing test. |
| Domain | 250 (+5 skipped) | 250 (+5 skipped) | `api:check`: 215 operations, up to date |
| City | 157 | 157 | jsdom canvas messages are pre-existing noise |
| Controlled API Playwright | 49 | **56 passed** | +7 in `api-landing.spec.ts` (see the list below). Full suite: 56/56 in 11.4 min. Landing spec re-run on the final build: 7/7. |
| Mock journeys (J1–J7) | — | **7 passed, 1 skipped** | The skip is the desktop variant of the `@mobile` J7 (by design) |
| Typecheck and lint | — | Pass | web, domain, city |
| Builds | — | Pass | mock build, API build (`/` 8.28 kB, First Load 202 kB), `city:prepare` (private-marker check passed) |

The 7 new landing tests:

1. desktop video, CTA links and the remembered pause;
2. readability over every second of the video;
3. reduced motion and data saver download no video;
4. video failure;
5. phones, signed in and out;
6. the header shift sweep (48 combinations);
7. keyboard order and focus.

**Note on the first mock-journey run.** J1, J2 and J5 failed inside the 3D city app because my earlier `city:prepare` had built the city without setting `VITE_DATA_MODE` explicitly. Rebuilding with `VITE_DATA_MODE=mock` fixed all three; no code was changed. This was an environment mistake on my side, not a regression.

## 14. Files changed

| File | Change |
|---|---|
| `frontend/web/src/app/(public)/page.tsx` | Landing page rewritten (sections in §5) |
| `frontend/web/src/app/(public)/landing.css` | **New.** Scoped landing styles |
| `frontend/web/src/components/landing/hero-video.tsx` | **New.** Video policy and component |
| `frontend/web/src/components/shell/site-chrome.tsx` | Shared header: account states, menu, fixed slot; landing modifiers for the header and footer |
| `frontend/web/src/app/globals.css` | New shared header CSS. The old `.hero*` rules (used only by the old landing page) were removed. `.site-main` min-height now uses the 60 px header. |
| `frontend/web/src/components/enter-city-button.tsx` | Optional `icon` and `trailing` props (defaults unchanged) |
| `frontend/web/next.config.mjs` | Immutable cache headers for the landing media and images |
| `frontend/web/public/media/landing/*` | **New.** WebM and MP4 (§7) |
| `frontend/web/public/images/landing/*` | **New.** Posters, card images and CTA image (§8) |
| `frontend/web/tests/landing.test.tsx` | **New.** 15 unit tests |
| `frontend/e2e/tests/api-landing.spec.ts` | **New.** 7 controlled e2e tests |
| `frontend/e2e/playwright.api.config.ts` / `playwright.config.ts` | Register the landing spec in the API config; exclude it from the mock config |
| `frontend/docs/LANDING_PAGE_VISUAL_REDESIGN_REPORT.md` | **New.** This report |

`site-chrome.tsx`, `globals.css`, `enter-city-button.tsx`, `next.config.mjs`, `page.tsx` and the Playwright configs already had uncommitted G06/G06.1 edits. Those edits were kept.

`frontend/web/next-env.d.ts` is generated by Next and was rewritten by the builds. It now matches the committed content, so it no longer appears in `git status`.

## 15. Screenshot locations

All evidence is in `frontend/e2e/visual/out/g062-landing/`. The folder is gitignored, like earlier visual evidence.

- **`baseline/`:** screenshots of the page before the change, `measure-before.json`, `routesize-before.txt`.
- **`after/`:** the same scenarios after the change, `measure-after.json`, `routesize-after.txt`.
- **Landing, desktop:** `desktop-hero.png`, `desktop-full.png`.
- **Landing, phone:** `mobile-hero-signed-in.png`, `mobile-hero-signed-out.png`, `mobile-full.png`, `mobile-menu-signed-in.png`, `mobile-menu-signed-out.png`.
- **Landing, tablet:** `tablet-768-in.png`, `tablet-768-out.png`, `tablet-1024-in.png`, `tablet-1024-out.png`.
- **Landing, special states:** `reduced-motion.png`, `video-failure.png`.
- **Readability:** `readability-video-00s/06s/12s/18s.png` (text hidden, to show the scrim), `hero-contrast.json`.
- **Shared header on other pages:** `header-opportunities-1440-signed-in.png`, `header-opportunities-390-signed-in.png`, `header-games-1440-signed-in.png`, `header-games-390-signed-in.png`, and `layout-shift.json` (48 combinations).
- **`tools/`:** `measure.mjs`, `lcp-probe.mjs`, `routesize.mjs` (the lab scripts behind §12).

In `mobile-full.png`, "Organisations —" and "Upcoming city events: Sign in required" come from the test's minimal signed-out API mock, not from the page design.

## 16. Limitations and blockers

1. **Missing cinematic artwork.** The references show generated night-time concept art and illustrated buildings, which were not supplied as assets. The implementation uses real daytime footage and captures under a dark scrim. Assets needed to match the references more closely:
   - a night or dusk city video loop (or a night lighting pass in the city app);
   - four card illustrations (careers, companies, community, games);
   - a CTA panorama.
2. **No preview video.** "Watch the Preview" was left out. It can be added once a real preview exists.
3. **Source footage artefacts.**
   - A faint `delogo` smudge remains where the cursor was in segment B and on the community card.
   - The segment-C crop cuts the word "Build" off the top of the Kestrel billboard, to keep the cursor out of frame.
   - Clean recordings, without HUD or cursor, would remove both problems.
4. **Data saver** is detected only in Chromium (`navigator.connection.saveData`). `prefers-reduced-data` is not supported in stable browsers. Other browsers rely on reduced motion and the pause control.
5. **Phones never autoplay** (the static-poster policy below 768 px), by design.
6. **Signed-out `/games` layout shift (pre-existing, not header-related).** The Games Hub's auth-pending placeholders collapse for signed-out visitors and move `section.hub-explore` up. CLS is 0.14 at 768 px and 0.066–0.073 on phones; signed in it is ≤ 0.034. The header share is 0.
   - This comes from G06.1 Games Hub behaviour (G06.1 measured signed-in visitors only).
   - It was **not fixed here**, because the Games Arena must not be redesigned in this pass.
   - Recommended follow-up: give the pending panels the same reserved height as the signed-out content, or render the signed-out state at the same size.
7. **Lab-only performance.** No field (RUM) data and no physical-device testing (§12).
8. **Mobile LCP** is about 0.1–0.35 s slower in median than before, inside a ±0.4 s lab spread (§12).
9. **Backend dependencies:** none new. The stats and latest sections use the existing public endpoints.

## 17. Final git status

- HEAD is still `6eafbcd`. Nothing was committed, pushed, merged or rebased.
- `backend/` and `packages/` are clean. The owner's `README.md` change and the source videos (`?? refeerences/videos/`) are untouched.
- Entries added or changed by G06.2:
  - ` M frontend/web/src/app/(public)/page.tsx`, ` M frontend/web/src/app/globals.css`, ` M frontend/web/src/components/shell/site-chrome.tsx`, ` M frontend/web/src/components/enter-city-button.tsx`, ` M frontend/web/next.config.mjs`, ` M frontend/e2e/playwright.api.config.ts`, ` M frontend/e2e/playwright.config.ts`. All of these were already modified by earlier uncommitted work.
  - `?? frontend/web/src/app/(public)/landing.css`, `?? frontend/web/src/components/landing/`, `?? frontend/web/public/media/`, `?? frontend/web/public/images/landing/`, `?? frontend/web/tests/landing.test.tsx`, `?? frontend/e2e/tests/api-landing.spec.ts`, `?? frontend/docs/LANDING_PAGE_VISUAL_REDESIGN_REPORT.md`.
- All other entries are the earlier uncommitted G02–G06.1 and diagnostic work, unchanged by this pass.
- No servers started for this work are still running.

## 18. Readiness

Ready for owner review:

- landing page redesigned to the references (with the documented asset deviations);
- optimised and policy-gated video;
- shared header layout shift fixed and verified at 0 on three pages and 8 widths;
- all suites green.

Decisions for the owner:

1. Accept the daytime real-footage interpretation, or supply night or illustrated assets (§16.1).
2. Whether to commission clean (HUD-free, cursor-free) recordings.
3. Whether to schedule the Games Hub signed-out layout-shift fix (§16.6) as a separate games task.

G07 has not been started.
