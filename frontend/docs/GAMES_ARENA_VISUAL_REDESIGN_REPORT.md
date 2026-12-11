# Grooveli Games Arena: Visual Redesign Report (Assignment G06.1)

Date: 2026-12-10 · Scope: `frontend/` only · Status: implemented and verified with controlled fixtures. **Not committed.** Waiting for owner review. G06.2 (landing page) and G07 have not been started.

This pass changes presentation and interaction polish only. No game rule, service, query hook, polling or backoff rule, authorisation check, invitation rule or availability control was changed. No backend, schema or `packages/` file was touched.

## 1. Initial repository state

| Item | Value |
|---|---|
| Branch | `Frontend-elsuraj` |
| HEAD | `6eafbcd` (feat(games): integration support for the frontend proxy) |
| Working tree | G02–G06 games work uncommitted. The owner's one-line `README.md` change was preserved and not modified. |
| Games pages before | Light "web app" styling shared with the rest of the site. Plain heroes, a flat catalogue, flat 2D boards and pieces. A 1,631-line games block sat in the global stylesheet, so every page on the site downloaded it. |
| Baseline screenshots | Copied before any change to `frontend/e2e/visual/out/g061-baseline/{g03-movers,g04-chess-draughts,g05-ludo,g06-games-hub}/` |
| Baseline bundle (API build) | See §9 |
| Test baseline | Web 412 · Domain 250 (+5 skipped) · City 153 · controlled API Playwright 48 |

## 2. Design interpretation and decisions

- **Theme scoped to the games only.** `app/(public)/games/layout.tsx` wraps every `/games` route in `ArenaShell`, which renders `div.arena`. The arena theme re-points the existing design tokens (`--g-*`) inside `.arena` only:

  | Token | Value |
  |---|---|
  | Background | `#080D1B` |
  | Panel | `#111A2E` |
  | Elevated | `#1D2942` |
  | Text | `#F1F5FF` |
  | Violet | `#7955F5` |
  | Cyan (focus) | `#22D3EE` |

  The site header, the footer (dark on games pages via `body:has(.arena)`), dashboards and the landing page are not restyled.
- **Games CSS loads only on games routes.** The games stylesheet moved from `globals.css` to `app/(public)/games/games.css`, which is imported by the games layout. Non-games pages no longer download it (see §9).
- **Restrained neon.** Violet is used for primary actions, the current state and the active player. Cyan is used for focus and "up to date" signals. Glows are limited to the active player and the current die. Wood, ivory and ebony are used for the boards.
- **No looping animation during play.** Turn state is a static halo, not a pulse. A turn can last minutes, and a never-ending animation repaints every open game page (see §10, Ludo). The only animations added are two one-shot entrance transitions (`arena-rise`). All motion is disabled under `prefers-reduced-motion`.
- **Board-first layout.** Two layouts:
  - At 1280 px and wider, the two chess or draughts player panels stand beside the board, as in the references, using the existing DOM order (top panel, board, bottom panel) and a CSS grid.
  - Below 1280 px, the panels stay above and below the board.

  On tablets and small laptops with limited height, game screens use a slim banner so the board and both clocks start higher.
- **Players show initials, not photos.** Session players only carry `displayName`, so avatars are initials with the colour or side badge. No photo avatar or online indicator is invented.
- **No new dependency and no webfont.** The existing display font stack is used. All artwork is original inline SVG (see §5).
- **Copy corrections found during the pass:**
  - The game entry pages still told users to invite friends "from this page", but since G06 invitations are made from the Hub. The text now says "choose **Invite friends** in the Games Hub…", with a link.
  - The site header gained a "Games" link so the arena is reachable from every page.

## 3. Reference-to-implementation comparison

The seven approved reference images were compared screen by screen with the controlled-fixture screenshots (§13). Anything a reference shows that the product does not support was deliberately **not** reproduced.

| Screen | Matches the reference | Deliberately not reproduced (product or backend does not support it) |
|---|---|---|
| Games Hub | Left arena navigation, cinematic hero with title, lead, Play now / Invite friends, Continue playing and Invitations side by side, five-column catalogue with original cover art, status badges and Play buttons, Return to City | Leaderboards, rankings, player statistics, counts of online players, photo avatars. Draughts shown "Available": availability comes from the backend, which still reports `coming-soon` (release blocker, §11). |
| Chess | Framed wooden board, dimensional pieces (ivory and ebony gradients, gold accents), two player panels with avatar, side badge and server clock, turn indicator, move history, legal-move highlights, promotion dialog, Draw / Resign / Flip | Four-player chess, ratings, "Ranked", Undo, a computer opponent, a 10-minute selector, a settings panel |
| International Draughts | Accurate 10×10 board with square numbers, dimensional discs with rims, crowned kings, mandatory-capture and capture-route selection, move history in square numbers, Draw / Resign | "Ranked", "Best of 1", Restart, settings |
| Ludo | Framed board with the original geometry, dimensional tokens with ownership shapes, player panels with colour badge and clock, a die on a pedestal, light dice motion (reduced-motion aware) | "End turn", a "Turn time 30s" timer, chat, a Friends list, game settings, connection bars, a notifications bell |
| Grooveli Movers | 2.5D warehouse: floor tiles, wall blocks with top and side faces, wooden crates with lids and nails, glowing delivery spots, a worker figure in hard hat and hi-vis vest, a d-pad, Undo / Restart, a level track (✓ solved, current, ahead) and the stats bar | Multiplayer race, ten levels, stars, hints, a timer, previous/next-level buttons. The six levels, the seven board symbols and the exact geometry are unchanged. |
| Landing pages (two images) | Not in scope (G06.2) | — |

Major discrepancies found during review, and how they were fixed:
- **Phone Hub:** the catalogue fell below the first screen. Fixed with a compact phone hero and panels; reference order kept.
- **Page wider than a 412 px phone:** an `sr-only` count escaped the arena strip's scroll box and widened the page. Fixed: the strip is now its containing block.
- **Avatar badge on phones:** it covered the initials. Fixed by moving the badge outside the initials and making it smaller.
- **Tablet height:** the board started below the fold at 1024×768. Fixed with a slim banner on game screens.
- **Banner on phones:** the art competed with the title text. Fixed by fading it further under the text.

## 4. Shared component architecture

| Component | File | Role |
|---|---|---|
| `ArenaShell`, `ArenaNav` | `components/games/arena/arena-shell.tsx` | Frame for every `/games` page. A labelled `nav` ("Games Arena") with the Hub, the five games, My Games, Invitations (pending count from the cached invitations query; never polls) and Game History, plus Return to City. A sidebar at 1100 px and wider; a single scrollable row below that. |
| `ArenaDefs` | `arena/arena-defs.tsx` | One zero-size SVG holding the shared gradients (ivory, ebony, gold, disc rims, the four Ludo colours, crate, wall, floor, target, die). CSS uses `fill: url(#ga-…) <solid fallback>`. |
| `ArenaIcon`, `GAME_ICON` | `arena/arena-icons.tsx` | Twelve 24×24 stroke icons, each `aria-hidden`. |
| `GameCover`, `HubHeroArt` | `arena/arena-art.tsx` | Original covers for the five games and the Hub hero, built from small helpers (perspective board, pieces, discs, an isometric die, skyline, bokeh). Per-instance gradient ids come from `useId`. |
| `GameBanner` | `components/games/game-shell.tsx` | Banner for each game: art, icon, the page's only `h1`, subtitle, and an optional status area (turn, level stats). Used by every game screen, entry page and state page. |
| `GameCardArt` | `hub/hub-art.tsx` | Cover and thumbnail sizes, used by the catalogue, Continue playing and invitations |
| `PlayerAvatar` | `multiplayer/match-parts.tsx` | Initials with a side or colour badge, used by the chess, draughts and Ludo panels |
| `ChessPieceShape` | `chess/chess-pieces.tsx` | One piece-shape source for the board and the art |
| `WallPiece`, `MoverPiece` (worker), `CratePiece`, `TargetMark` | `movers/movers-board.tsx` | The warehouse pieces. The `data-piece` hooks used by the tests are unchanged. |
| `LevelTrack` | `movers/movers-game.tsx` | Replaces the progress bar. Each step carries a text state (sr-only), not colour alone. |

No game service, query hook, adapter, polling or recovery code was modified.

## 5. Artwork inventory and sizes

All artwork is **original inline SVG**, written by hand for this assignment. None was generated by an image model, downloaded or hotlinked. There are no raster files.

| Artwork | Where | Size |
|---|---|---|
| Hub hero (king, knight, pawns, die, board, skyline) | `arena-art.tsx` `HubHeroArt` | Part of `arena-art.tsx` (467 lines of source, compiled into the games JS; see §9) |
| Five game covers | `arena-art.tsx` `GameCover` | Same |
| Shared gradients | `arena-defs.tsx` | 116 lines of source |
| Icons (12) | `arena-icons.tsx` | 91 lines of source |
| Pieces, discs, tokens, warehouse tiles | Existing piece components, restyled | — |
| **Raster artwork** | — | **0 KB**: well inside the 600 KB total budget. There are no WebP or AVIF files yet (see §12). |

## 6. Files changed

**Web: new**
- `src/app/(public)/games/layout.tsx`: the arena frame and the route-scoped stylesheet import.
- `src/app/(public)/games/games.css`: the games stylesheet moved out of `globals.css`, plus the arena section. Obsolete hero and side-column rules were removed.
- `src/components/games/arena/arena-shell.tsx`, `arena-defs.tsx`, `arena-icons.tsx`, `arena-art.tsx`.
- `tests/games-arena.test.tsx`: 5 tests.

**Web: changed**
- `src/app/globals.css`: the games block was removed.
- `src/components/shell/site-chrome.tsx`: added the header "Games" link.
- `src/components/games/game-shell.tsx`: `GameBanner`, and `gameId` on `GameShell` and `GameStateFrame`.
- `src/components/games/games-catalogue.tsx`: card layout, meta line, status badge, "Play →" (same accessible name and test id).
- `src/components/games/hub/games-hub.tsx`, `hub-art.tsx`, `my-games.tsx`, `invitations.tsx`: the Hub layout and artwork. Also in `games-hub.tsx`: a reserved summary slot, a one-row reserve in each panel, and placeholders while the session is checked (layout stability, §9). Only rendering changed; no query or request changed.
- `src/components/games/multiplayer/multiplayer-entry.tsx` (banner and invite copy), `match-parts.tsx` (avatars), `match-game.tsx`, `waiting-lobby.tsx` (banner id).
- `src/components/games/chess/chess-pieces.tsx`, `draughts/draughts-play.tsx`, `ludo/ludo-screen.tsx`: pieces and panels.
- `src/components/games/movers/movers-board.tsx`, `movers-entry.tsx`, `movers-game.tsx`: warehouse art and the level track.
- `tests/games-hub.test.tsx`, `games-chess-draughts.test.tsx`, `games-ludo.test.tsx`: assertions follow the new copy and headings. Each still checks the same behaviour (§10). `games-hub.test.tsx` also gains one test for the session-pending state.

**City**
- `src/scene/games/gamesAssets.ts`, `GamesZone.tsx`, `src/world/gamesZone.ts`: signage and station names.
- `src/ui/CityMap.tsx`, `src/app/App.tsx`: the map's games line now comes from the games service.
- `src/app/config.ts`, `.env.example`: the `VITE_WEB_URL` fallback.
- `tests/games.test.tsx`, `tests/markets.test.ts`: +4 tests.

**E2E**
- `tests/api-games-hub.spec.ts`: heading copy, and a new width-sweep test.
- `tests/api-movers.spec.ts`: heading copy; the Movers link is scoped to its catalogue card.

**Docs**
- `docs/integration/DEPLOYMENT.md`: the `VITE_WEB_URL` behaviour.
- This report.

### City Games Zone (§13 of the brief)

**Signage.** The 3D signs, station prompts and the puzzle console now read **International Draughts**, **Grooveli Movers** and **Pool**.
- Long names wrap onto two fitted lines on the sign texture.
- No geometry was added.
- The 3D signs carry names only. They are merged into one static batch at load, so a live status cannot be baked into them. Live status stays where it is already supported: the station panels and, now, the city map's Games Zone line (`gamesZoneSummary`, from the games service). Previously the map said all five games were "coming soon".
- Two hard-coded claims were removed:
  - the puzzle console said "Coming soon" although Movers is playable;
  - the chess-terrace screen promised "Tournaments & leaderboards, coming soon", a feature that isn't planned. It now names the terrace and points to the Games Hub.

**`VITE_WEB_URL`.** It previously fell back to `http://localhost:3000` in every build. It now resolves as follows:
- a valid absolute http(s) value without credentials is used;
- in development, it falls back to `http://localhost:3000`;
- in a production build, it falls back to the page's own origin. This is correct because the deployed city is served by the web app under `/city/`.

A production city therefore never silently links to localhost. A city deployed standalone on another origin must set the variable; this is documented in `DEPLOYMENT.md`. Unit tests cover all three cases.

## 7. Desktop and mobile verification

All browser checks below ran with controlled fixtures (`page.route`) against the local production build. Nothing was played on the hosted service, and no physical phone or GPU was used.

- **New width sweep** (`api-games-hub.spec.ts`, "Games Arena pages fit 320–1920 px…"). Ten arena pages were checked at seven widths: 320, 375, 390, 768, 1024, 1440 and 1920 px, which is 70 page loads. The pages:
  - the Hub, and the Chess, Ludo and Movers entry pages;
  - Draughts unavailable, Pool coming soon;
  - History, Invitations;
  - a chess game in progress, and a Ludo waiting lobby.

  Each load asserted no horizontal overflow, one `h1`, no unlabelled `role="img"`, and the arena navigation present.
- **Existing phone tests** for the Hub, Chess and Draughts, Ludo and Movers (412×915 and mobile emulation): no sideways scrolling, games reachable in the first screen, touch controls, list alternatives to the boards.
- The sidebar becomes a horizontal strip below 1100 px. On wide screens the chess and draughts boards are sized to the viewport height (`calc(100svh - 240px)`), so both clocks stay visible at 1366×860 and 1440×900.

## 8. Accessibility

- One `h1` per page, in the banner. All decorative SVG is `aria-hidden`. Boards and pieces keep their existing labels and roles.
- The arena navigation is a labelled `nav` with `aria-current="page"` (including during play). The invitation count reads "2 pending".
- Turn, side, colour and state are never signalled by colour alone:
  - the "To move" badge text, "White · you" and colour names in the panels;
  - Ludo tokens have ownership shapes;
  - the Movers level track has "solved", "current" and "locked" text;
  - status badges have text.
- Contrast: arena text `#F1F5FF` and muted `#A8B3CF` on `#080D1B` to `#1D2942`; badge colours are overridden for AA on dark. Focus rings use cyan `#22D3EE` and are visible on every control. Forced-colours rules are kept for boards, tokens and warehouse tiles.
- Motion: two one-shot entrance transitions and the existing dice tumble. All are removed under `prefers-reduced-motion`. No speculative state is animated: pieces move only after the server confirms.
- Live regions, dialogs (dark theme, centred, focus-trapped native `dialog`), keyboard play and list alternatives are unchanged from G03–G06.

## 9. Before/after performance

**Route JavaScript** (Next.js API build, First Load JS; shared JS 103 kB in both):

| Route | Before | After |
|---|---|---|
| `/games` | 232 kB (route 4.81 kB) | 231 kB (route 5.19 kB) |
| `/games/[gameSlug]` | 229 kB (6.5 kB) | 228 kB (5.95 kB) |
| `/games/[gameSlug]/play/[sessionId]` | 240 kB (9.5 kB) | 245 kB (15.1 kB): the banner art and arena components |
| `/games/history` | 209 kB (1.38 kB) | 217 kB (1.39 kB): the arena frame and navigation, shared by every games page |
| `/games/invitations` | 222 kB (2.45 kB) | 218 kB (2.45 kB) |

**CSS** (API build output):

| | Before | After |
|---|---|---|
| Non-games pages (home, opportunities, dashboards…) | 45,268 B (one stylesheet shared by every route) | **18,956 B** (4,950 B gzip): the global stylesheet only, about 58% less |
| Games pages | 45,268 B | 18,956 B global + **47,778 B** games stylesheet (10,798 B gzip), loaded only by `/games` routes |

Even before the restyle, the games CSS was the larger share of the old shared file. Moving it behind the games layout means the rest of the site no longer pays for it.

**3D city:** game pages load no Three.js, no `/city/` assets, no models or textures, and open no WebSocket. This is asserted on all 70 page loads of the width sweep and by the existing Ludo, Movers and Hub specs.

**Layout stability (CLS):** measured on every one of the 70 width-sweep loads with a `layout-shift` PerformanceObserver; results in `visual/out/g061-arena/layout-shift.json`. The test asserts games-content CLS < 0.1 (the Core Web Vitals "good" threshold) on every load. The measurement found three real problems, all fixed:

| Cause | Before the fix | Fix |
|---|---|---|
| The arena grid stretched its rows to the page's minimum height, so a short loading state sat lower and the content jumped up when it loaded (game, lobby, invitations and history pages, 320–1024 px) | up to 0.31 | `align-content: start` on `.arena` |
| The Hub rendered nothing in the panel area until the session was known, then inserted the panels above the catalogue | 0.09–0.26 | Panel-shaped placeholders while the session is checked (hidden from assistive tech; no private request is made) |
| The Hub summary line and the first game or invitation row appeared late | 0.03–0.07 | A reserved summary slot; panel bodies reserve one row (≥720 px) |

**After: games-content CLS is at most 0.073 across all 70 loads.** That maximum is the Hub on phones, where a second game row still adds height. It is 0 on most pages.

**Not fixed (outside this assignment):** the shared site header on phones (375–390 px) shifts by **0.158–0.170** for signed-in users in API mode. Its button row swaps "Sign in · Get started" for "My Grooveli" once the session is known, and the header shrinks from two lines to one. The same 0.158 shift was measured on `/opportunities`, a non-games page. It is site chrome rather than the games pages, so it is recorded separately (`siteHeader` in the JSON). The recommended fix is in the shared header: hold the signed-in layout's width for the auth buttons while the session is checked.

**Rendering cost:** a looping turn-badge pulse added early in this pass made every open game page repaint continuously. It was found because the four-player Ludo test overran its timeout: Playwright recorded 3,684 screencast frames (≈300 MB) across four pages. The pulse was replaced by a static halo. The same test then took 1.2 minutes again and passed.

## 10. Tests

| Suite | Baseline | Result |
|---|---|---|
| API contract check (`api:check`, local OpenAPI file) | Up to date | Up to date: 215 operations (199 envelope, 16 bare) |
| Domain: typecheck, lint, tests | 250 passed, 5 skipped | Typecheck and lint pass; 250 passed, 5 skipped (no domain change) |
| Web: typecheck, lint, tests | 412 | Typecheck and lint pass; **418 passed** (412 + 6 new) |
| City: typecheck, lint, tests (`VITE_DATA_MODE=mock`) | 153 | Typecheck and lint pass; **157 passed** (153 + 4 new) |
| Web mock build (`NEXT_PUBLIC_DATA_MODE=mock`) | Pass | Pass (same route sizes as the API build) |
| API build (`build:api`: city `dist-api`, web `.next-api`) | Pass | Pass. The web build was re-run after each later CSS or Hub change; the final suite ran on the final build. |
| `city:prepare` | Pass | Pass: the bundle scan found no private markers; the city was copied to `web/public/city` |
| Controlled API Playwright | 48 | **49 passed** (48 + the new sweep) on the final build, 11.6 min, no retries |

Assertions changed, and why. Each still checks the same behaviour:
- **Hub heading:** "Grooveli Games Hub" became "Games Hub" (the reference title).
- **Catalogue meta line:** it now reads "Single player · Puzzle".
- **History links:** the "Game history" and "Past games" links now point to `/games/history`.
- **Invite sentence:** the stale sentence was replaced by the Hub instruction, and the test now checks the link to `/games`.
- **Movers spec:** the Movers link is scoped to its catalogue card, because the arena navigation now also links to Movers.

No assertion was removed or loosened.

New tests:
- Web, `games-arena.test.tsx` (5):
  - navigation names and URLs, with no leaderboard, ranking or old names;
  - the current page, including during play;
  - the invitation count only when the list has loaded;
  - shared paints rendered once;
  - the banner has one `h1` and its art is hidden from assistive technology.
- Web, `games-hub.test.tsx` (1): while the session is checked, the panel placeholders are hidden from assistive technology, no sign-in prompt or panel heading is shown, and no private request is made.
- City (4): station names; the map line comes from the catalogue; the `VITE_WEB_URL` production fallback, and rejection of invalid values.
- E2E (1): the 70-load sweep, covering width, accessibility, no 3D city or WebSocket, and layout shift (games-content CLS < 0.1 on every load).

Note: the existing city "HQ resources" unit test failed once while a web production build was running on the same machine, then passed on every rerun. It is timing-sensitive under heavy load and is unrelated to this change.

## 11. Backend blockers and dependencies (unchanged by this pass)

- **International Draughts capture defect:** still a release blocker. It was not worked around in the frontend. The backend keeps Draughts `coming-soon`, and the UI follows that.
- **WebSocket:** still disabled by default, pending the owner's decision on abandonment handling.
- **Hosted gameplay:** not verified against the hosted backend. The hosted backend was not contacted in this pass.
- **Photo avatars:** session players carry only `displayName`. Photo avatars would need a backend field.
- **Pool:** there is no web client. It stays "Coming soon" whatever the catalogue says (the G06 rule). The arena navigation shows a static "Soon" tag for it.

## 12. Missing assets (requested; not generated)

There is no capability here to produce photographic or painterly raster artwork, and none was claimed. The inline SVG art is complete and shipped; it does not stand in for missing pictures. If the owner wants richer raster art in the style of the references, these are the assets to supply:

| Asset | Size (px) | Format | Budget |
|---|---|---|---|
| Hub hero | 1600×560 (with 2× crop safe area) | WebP (AVIF optional) | 150–250 KB |
| Game covers: Chess, International Draughts, Ludo, Pool, Grooveli Movers | 640×400 each | WebP | 30–60 KB each |
| Game banners (optional; covers can be reused) | 1200×240 each | WebP | ≤ 60 KB each |

Total with all covers: ≤ 600 KB. They would replace `HubHeroArt` and `GameCover` behind the same components, with the SVG kept as the fallback. A display webfont matching the references would need a licensing decision by the product team. None was added.

## 13. Screenshot locations

All screenshots are controlled-fixture captures of the local production build, not hosted gameplay. The folders are git-ignored (`frontend/e2e/visual/out/`).

| Folder | Content |
|---|---|
| `g061-baseline/` | **Before**: copies of the G03–G06 screenshots, taken before any change |
| `g061-arena/` | **After**: ten arena pages × seven widths (`<page>-<width>.png`). Includes the Hub, entry pages, Draughts unavailable, Pool coming soon, History, Invitations, a chess game and a Ludo waiting lobby. |
| `g06-games-hub/` | After: Hub desktop and mobile, invite dialog, accept invitation, chess from an invitation, city directory Games Zone and panel |
| `g04-chess-draughts/` | After: chess active, legal moves, promotion, check, resign dialog, result; draughts active, mandatory capture, capture routes, king, result; phones |
| `g05-ludo/` | After: two, three and four players, dice result, token selection, shared square, home column, resign dialog, result, unavailable, phones |
| `g03-movers/` | After: entry, desktop and phone gameplay, crate on target, restart confirmation, level complete, final completion, unavailable, not found |
| `g061-city/` | After: the 3D Games Zone, captured from a local city dev server in mock mode with SwiftShader software rendering (not a GPU). `city-games-zone-plaza*.png` show the whole zone; `sign-*.png` are 4× crops of each sign. `sign-textures-direct.png` draws the sign textures at full resolution and shows the names fit: in the 3D view the far-away "International Draughts" sign loses its last thin letter to texture minification, but the texture itself is complete. |

## 14. Git status

- Branch `Frontend-elsuraj`, HEAD `6eafbcd`. Nothing was committed, pushed, merged, rebased or deployed.
- `README.md` keeps only the owner's one-line change, untouched.
- `backend/` and `packages/` have no changes.
- `web/next-env.d.ts`: the API builds switch its reference to `.next-api`; the final mock build wrote it back to the committed content, so it shows no diff.
- G06.1 files are listed in §6. New untracked files: `web/src/app/(public)/games/` (layout and stylesheet, inside the already untracked games folder), `web/src/components/games/arena/`, `web/tests/games-arena.test.tsx`, and this report.
- Build outputs and screenshots are git-ignored: `.next`, `.next-api`, `dist`, `dist-api`, `web/public/city`, `e2e/visual/out/`.
- No blanket restore, reset, clean or stash was used. The e2e spec was temporarily instrumented for diagnosis three times; each time it was restored from a backup copy and checked byte-for-byte with `cmp`.

## 15. Readiness

**Ready for owner review.** The redesign covers the Hub, the five game pages, the Chess, Draughts, Ludo and Movers screens, the lobby, the invitations and history pages, the dialogs and the City signage. All G02–G06 behaviour is preserved, and every required check passes (§10).

Before release, these remain open:
1. The International Draughts capture defect (backend release blocker).
2. Hosted gameplay acceptance (G07).
3. The WebSocket and abandonment decision.
4. Optionally, the raster assets in §12.
5. The shared site-header layout shift on phones (§9), which is outside the games scope.

No physical phone or GPU testing was done. All browser evidence comes from Chromium in controlled-fixture mode.

Stopped here for owner review. G06.2 (landing page) and G07 have not been started.
