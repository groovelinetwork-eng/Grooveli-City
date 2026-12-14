# Grooveli Movers — Implementation Report (Assignment G03)

Date: 2026-12-10 · Branch `Frontend-elsuraj` · Scope: frontend only (`frontend/web`, `frontend/e2e`, docs). No backend, database, platform-admin, hosted-API, WebSocket, dependency, commit, push or deployment activity.

**Readiness, in one line:** Grooveli Movers is complete and verified against controlled fixtures built from real engine output. It has **not** been played against a hosted backend, and it will only be playable there once the platform turns `puzzle` to `available` (see §14).

---

## 1. Baseline

| Item | Value |
|---|---|
| Branch / HEAD | `Frontend-elsuraj` at `6eafbcd` (`feat(games): integration support for the frontend proxy`) |
| `git fetch origin` | `origin/main` still `6eafbcd`; nothing merged or rebased |
| Backend contract changes since G02 | None (same commit; generated contracts unchanged, `api:check` 215 operations in G02) |
| Working tree at start | The 25 uncommitted G02 entries (17 modified, 8 untracked) — all preserved untouched |

## 2. Verified puzzle mechanics (G03-01)

Read from `backend/api/src/games/engines/puzzle.engine.ts`, `games.service.ts`, `play.service.ts`, `games.controller.ts` and `test/ludo-puzzle.e2e-spec.ts`, then confirmed by running the engine read-only (§11).

| Topic | Verified behaviour | Source |
|---|---|---|
| Creation | `POST /games/puzzle/sessions` with `{mode: 'solo-challenge' \| 'practice'}`; both start `active` at once with one seat `p`. Matchmaking and invite-friend → 400 ("This game is single-player"). Creation enforces platform availability (409 `NOT_ALLOWED_IN_STATE` "coming soon"/"under maintenance"). | `games.service.ts:50-79, 93` |
| Modes | Identical gameplay. The payload carries no `mode`, so the two cannot be told apart afterwards (not inferred anywhere). The UI starts `solo-challenge` (§4). | `games.service.ts:72-79` |
| Initial level | Level 1 "First Delivery", steps 0, pushes 0, `solved: []`. Six levels: First Delivery, Two Crates, Loading Bay, Corner Office, Back Room, Market Day. | `puzzle.engine.ts:19-26, 111` |
| Board encoding | Rows of `#` wall, space floor, `.` spot, `$` crate, `*` crate on spot, `@` mover, `+` mover on spot; trailing spaces trimmed (rows can differ in length); leading spaces lie outside the walls (Back Room). | `puzzle.engine.ts:88-102` |
| Directions | `{action:'steps', steps: /^[UDLRudlr]{1,500}$/}`; U = y−1, D = y+1, L = x−1, R = x+1. | `puzzle.engine.ts:37-45` |
| Step / push counting | Each step is stored lower case (walk) or upper case (push); `steps` = count, `pushes` = upper-case count. | `puzzle.engine.ts:62-86` |
| Illegal steps | Wall: "Step n (D) walks into a wall"; blocked crate: "Step n (D) pushes a crate that can't move" → 400 `VALIDATION_FAILED`, nothing applied. | `puzzle.engine.ts:65-69`, `play.service.ts:190` |
| Undo | `{action:'undo', count?: 1..500}` removes the last `min(count ?? 1, steps)` steps of the current level only; 0 → 400 "Nothing to undo". Solved levels cannot be undone. | `puzzle.engine.ts:124-128` |
| Restart | `{action:'restart'}` clears the current level's steps; same session, solved levels kept. | `puzzle.engine.ts:121-123` |
| Completion & advancement | When a step solves the level the server records `{level, steps, pushes}` in `solved`, moves to the next level automatically and resets steps. Extra steps after a solve in the same request → 400 "send only the steps you need". | `puzzle.engine.ts:130-142` |
| Final completion | After six solves: `status: finished`, `toMove: []`, result `{outcomes: {userId: 'win'}, reason: 'all-levels-solved'}`; view has `board: []`, `mover: null`, level stays 6. Further actions → 409 ("This game is over"). | `puzzle.engine.ts:144-160`, `play.service.ts:322` |
| Level choice / replay / skip | **Not supported** by the backend. Not offered. | engine has no such action |
| Resumption | `GET /games/sessions/{id}` replays the stored steps; `GET /games/sessions?status=active` lists games in progress. Outsiders get 404. | `games.controller.ts`, `play.service.ts` |
| `expectedSeq` | Every move body is `{move, expectedSeq}`; mismatch → 409 `CONFLICT` "Out of date: the game is at action N". Undo and restart are moves and advance `seq` too. | `play.service.ts:162` |
| Rate limit | `POST …/moves` 120 per minute per user (also the global default for GETs). | `games.controller.ts:99`, `app.module.ts:23` |

## 3. Routes (G03-02)

| Route | Purpose | Notes |
|---|---|---|
| `/games` | Catalogue: all five games with the platform's availability. Only Grooveli Movers links to a page. | Others: "Web board coming later"; Pool "Coming soon". |
| `/games/grooveli-movers` | Description, how to play, legend; start or continue. | Unknown slugs → 404 (server `notFound()`); known games without a web board show an honest "being built" state. |
| `/games/grooveli-movers/play/{sessionId}` | Gameplay. | Server-side validation: other games' play URLs and malformed ids (`/^[\w-]{1,64}$/`) → 404 with no request. Refresh restores the board from the server. |

- Back to the catalogue, the game page and the city (`useCityHref`, a plain link; no city code is imported) from every games page.
- Duplicate prevention: creation only on an explicit click, guarded by a per-page lock and the G02 single-flight runner. Repeated clicks and remounts never create extra sessions. An unconfirmed create (timeout/network) refreshes the games list and asks the player to check it; it never retries.
- A failed "games in progress" lookup shows an error with retry and never starts a game.
- `/games` registered as `integrated` in `lib/integration/registry.ts` (otherwise API mode would show "integration pending").
- No site-header nav item, multiplayer lobby or city Games Zone change.

## 4. Decisions

1. **Start mode `solo-challenge`.** Both modes play identically, and the payload can't distinguish them, so offering a choice would show a difference the player can never see. Practice remains available to a later brief.
2. **Platform switch-off hides the board.** Moves aren't availability-checked by the backend, but a game the platform has put in maintenance or coming-soon is shown as such, with "saved games are kept". This avoids presenting a switched-off game as live.
3. **Restart confirmation** when it would discard real work: any crate pushed, or five or more steps. One or two exploratory steps restart directly. Restart is disabled when there is nothing to restart, since the engine would accept a no-op and spend a request.
4. **One step per request**, no batching. See §6.

## 5. Shell and board architecture (G03-03, G03-04)

- `components/games/game-shell.tsx` — game-agnostic `GameShell` (title, subtitle, nav, status bar, notices, board, controls, info, result slot, polite announcer) and `GameStateFrame` for loading, error and sign-in states. It holds no rules.
- `components/games/movers/movers-board.tsx` — React SVG, `viewBox` from the real board size (64 units per cell), scales to width.
  - **Art.** Original vector pieces:
    - warm two-tone floor tiles with seams;
    - dimensional navy walls (top face, side, brick lines);
    - dashed cyan delivery rings with a diamond core;
    - wooden crates with planks and a brace;
    - delivered crates in green with a **check badge** (a shape cue, not only colour);
    - a mover in a violet overall and amber hard hat.
  - **Rendering.** Restrained drop shadows, and a 110 ms mover glide that is removed under reduced motion. There is a forced-colours fallback. No images, fonts, emoji or external art.
  - **Outline.** Floor reachable from the mover is drawn; spaces outside the walls aren't, so irregular levels keep their outline.
  - **Updates.** Tiles and crates are memoised per position and contents; one step re-renders only changed cells. The mover is keyed by level so it doesn't glide across a new level.
- `lib/games/movers.ts` — board model (on top of the G02 `parsePuzzleBoard`), board description, key mapping, restart rule, solved-level detection and outcome copy. **No legality, pathing or solve logic.** Nothing predicts a move.

## 6. Controls (G03-05)

- **Inputs.** Arrow keys and W A S D, a large on-screen D-pad (64–72 px, `touch-action: manipulation`), Undo step, Restart level (with confirmation) and How to play (a dialog).
- **Actions sent.** Only `steps` (one direction), `undo` (no count) and `restart` are sent.
- **Keyboard scope.** The listener is attached only while the session is active, and removed on unmount or finish. It acts only when focus is on the page body, the board or the controls. It ignores:
  - auto-repeat;
  - Ctrl, Alt or Meta combinations;
  - inputs, selects, menus, tablists and dialogs;
  - anything while a dialog is open.
- **Conservative submission.** One action in flight. Presses during a pending action are dropped, not queued. Held keys send one step.
- **Why no batching.** The engine would accept multi-step strings atomically, but per the brief batching isn't introduced. The ordering, partial-failure and feedback trade-offs weren't demonstrated, so a fast player is bounded by round-trip time. That keeps them under 120 moves per minute in most conditions; §8 covers 429 handling.

## 7. Synchronisation (G03-06)

This uses only the G02 hooks: `useGameSession`, `useGameActions` and `useGameLobby`.

- Entry is authoritative: `GET /games/sessions/{id}`, with the create response seeding the cache.
- Every move sends the `seq` of the board on screen as `expectedSeq`.
- Responses merge with `pickNewerSession`, so a late, older answer never replaces a newer board. This is tested, including an undo whose response carries a higher seq.
- The single-flight runner cancels any in-flight refresh before sending. Outcomes:

  | Outcome | What happens |
  |---|---|
  | Conflict (409) | Refetch and say so; the step is never replayed |
  | Uncertain (network or timeout) | Refetch, and warn the player to check the board |
  | Illegal move (400) | One-step message ("Blocked: there is a wall above."); the board stays as the server has it, and is reconciled |

- **No polling.** Puzzle sessions are single-player, so polling is off; the hook's `gamePollInterval` is false. The board refreshes on window focus or visibility, on reconnect, and after every action.
- No local board state beyond the presentation model of the last server view. Animation is interpolation only.
- WebSocket stays off: `useGameRealtime` is not used on these pages, and the e2e run asserts that no socket was opened.

## 8. Progress, completion and errors (G03-07, G03-09)

- **Always visible:**
  - level x/6 and level name (subtitle);
  - steps, pushes, and crates delivered x/y;
  - a progress bar of solved levels;
  - a list of solved levels with their steps and pushes.
- **Level completion.** The banner reflects the server's automatic advance: "Level 1 complete: First Delivery — Delivered in 2 steps with 2 pushes. Grooveli has saved it and moved you on to level 2: Two Crates." It is announced politely. No next-level endpoint is invented.
- **Final screen** from the real result (`all-levels-solved`): a table of six levels with total steps and pushes. Other finish reasons get neutral copy. No scores, stars, XP, rewards, achievements or leaderboards; a test asserts none of these words appear.
- **States handled:**

  | State | Handling |
  |---|---|
  | Mock mode | Honest notice; no requests |
  | Signed out / expired | Sign in, with `next` back to the game |
  | Session check unavailable | Retry |
  | Not found / another account's game | "We couldn't find this game" |
  | A different game's session | Link to that game's page; no board |
  | Waiting or cancelled | Explanatory copy |
  | Platform coming-soon, maintenance or unsupported | Explanatory copy |
  | Catalogue failure | Retry |
  | Load failure | Retry |
  | Rate limited | Controls paused for `Retry-After` (1–60 s), with a message |
  | Unavailable or server errors | "Your board is unchanged" |
  | Finished | Result |
  | Malformed board | Error, not a guess |

## 9. Responsive and accessibility checks (G03-10)

- **Layout.** Desktop puts the board beside a side column (controls, then info). Below 900 px the layout stacks board → controls → info. Counters stay in the header on every width.
- **Mobile (Pixel 7).** No horizontal overflow, the board fits the viewport width, and touch targets are at least 44 px. All three are asserted in Playwright.
- **Keyboard.** The board is focusable with an instruction label. Focus is visible (global `:focus-visible` plus the board outline). All controls are named buttons.
- **Assistive technology.** The board SVG has a title and a live description: level, size, mover position, crates delivered. A polite announcer reports each move ("Pushed a crate right. 3 steps, 1 push."). Error notices use `role="alert"`; only info feedback is also announced, to avoid double reading.
- **Not colour alone.** Spots are dashed rings with a diamond, delivered crates carry a check badge, and the legend labels both.
- **Motion and contrast.** Reduced motion removes the glide via the global rule. A forced-colours fallback is included.
- **Not claimed:** full WCAG compliance. Spatial play depends on vision; the text description and announcements help but are not an equivalent non-visual game. No screen-reader user testing was done.

## 10. Performance (G03-11)

- **Bundle.** The `/games` routes contain no Three.js, R3F, city code or 3D assets; the web build contains none at all (searched all route chunks). There are no images, no game framework, no `requestAnimationFrame` loops and no continuous requests.
- **First-load JS** (gzip, summed from the mock-mode build manifest; Next's own API-mode figures are 197, 210 and 208 kB):

  | Route | First-load JS (gzip) |
  |---|---|
  | `/games` | 193 KiB |
  | `/games/[gameSlug]` | 206 KiB |
  | `/games/[gameSlug]/play/[sessionId]` | 203 KiB |
  | `/social` (comparison) | 219 KiB |
  | `/login` (comparison) | 248 KiB |

- **Rendering.** Tiles and crates are memoised, so a step re-renders only the cells that changed. The key listener, cooldown timer and queries are cleaned up on unmount, which is tested.

## 11. Tests and verification (G03-12)

| Check | Result |
|---|---|
| Real-engine fixture | `web/tests/fixtures/movers-engine.json`: 107 views (start plus every step of the six shortest solutions) and verbatim engine errors, produced by running `puzzle.engine.ts` read-only from a scratch harness. It covers all seven symbols (`+` at view 18, `*` at view 7). |
| New web tests | `web/tests/games-movers.test.tsx`: **50 passed** — board mapping across the whole run and all six levels; rendering of every symbol; irregular outlines; keys, repeats, modifiers and typing targets; payloads and `expectedSeq`; rapid presses and the busy drop; seq conflict without replay; uncertain writes; stale responses; undo; restart with and without confirmation; level progression; final completion; listener cleanup; mock mode; sign-in; not-found and auth isolation; account switch; platform maintenance; network failure with retry; rate limit; one session per click; continue; no auto-create on lookup failure; uncertain create; catalogue; route 404s. |
| Web suite | **28 files, 301 tests passed** (251 before G03 + 50) |
| Web typecheck / lint | `tsc --noEmit` clean · `eslint .` clean |
| Web production build | `next build` with `NEXT_PUBLIC_DATA_MODE=mock`: success |
| Bundle check | No Three.js or city code in the games route chunks (§10) |
| API-mode production build | `e2e build:api` (city `dist-api` + web `.next-api`): success; Next's first-load JS for `/games`, `/games/[gameSlug]` and `/games/[gameSlug]/play/[sessionId]` is 197, 210 and 208 kB |
| Playwright (API mode, browser-mocked backend) | `e2e/tests/api-movers.spec.ts`: **6 passed** (4 desktop-chromium 1366×860, 2 mobile-chromium Pixel 7); see §12 |
| Not rerun | City performance suites (unrelated; brief). Domain and city code unchanged in G03, so their G02 results stand. |

## 12. Browser smoke checks and screenshots (section 16)

Run: `npx playwright test -c playwright.api.config.ts tests/api-movers.spec.ts` on the API-mode production build at :3100. The backend is mocked in the browser by `page.route`, which replays the recorded real-engine run (accepts only the recorded next step, undo and restart; checks `expectedSeq`, with 409 when stale). There is no network, no credentials and no hosted API. `api-movers.spec.ts` was added to `testMatch`; the other API specs were not rerun (unchanged areas).

| Check | Result |
|---|---|
| Full journey (desktop) | Catalogue → game page → **double-click Start creates exactly one session** (`{mode:'solo-challenge'}`) → play page. Then **all 106 steps of the six levels by keyboard**, plus undo via the backend, restart confirmation (cancelled, no request), and page reload restoring the same board. Level-completion banner, then the final result with totals 106 steps and 36 pushes. Every move carried the on-screen seq (`0…n`, no gaps, no resend). **No WebSocket opened, no request outside the origin, no city, Three.js, glTF or KTX2 request.** |
| Stale tab | Another "tab" advances the game; the next key press gets 409, the board refreshes to the newer position, and the step is not replayed (one POST). |
| Phone (Pixel 7) and desktop | Board fits the viewport, **no horizontal overflow**, touch buttons ≥ 44 px, and a tap on the on-screen arrow plays one step. |
| Unavailable / errors | Platform maintenance with the platform's message: no Start button, no overflow. Another account's session: "We couldn't find this game". Unknown game slug `/games/sokoban`: HTTP 404. |

Screenshots (local, gitignored folder `frontend/e2e/visual/out/g03-movers/`). All come from controlled fixture states served by the browser-side mock; **none shows hosted gameplay**.

| # | Required state | File |
|---|---|---|
| 1 | Entry page | `01-entry-desktop-chromium.png` |
| 2 | Desktop gameplay | `02-desktop-gameplay-desktop-chromium.png` |
| 3 | Mobile gameplay | `03-mobile-gameplay-mobile-chromium.png` (also `-desktop-chromium`) |
| 4 | Crate on target | `04-crate-on-target-desktop-chromium.png` |
| 5 | Restart confirmation | `05-restart-confirmation-desktop-chromium.png` |
| 6 | Level completion | `06-level-complete-desktop-chromium.png` |
| 7 | Final completion | `07-final-completion-desktop-chromium.png` |
| 8 | Unavailable / error | `08-unavailable-{desktop,mobile}-chromium.png`, `08b-not-found-{desktop,mobile}-chromium.png` |

**Found during the screenshot review.** The first restart-confirmation screenshot showed the dialog pinned to the top-left corner. The global reset `* { margin: 0 }` in `globals.css` removes the browser's `margin: auto` centring of modal `<dialog>`s, so this affects **every `Dialog` in the web app** and was there before G03. G03 restores centring only for dialogs on the games pages (`.game-page ~ dialog.dialog:modal { margin: auto; }`). Fixing it app-wide is a one-line change, left to the owner because it touches unrelated pages.

## 13. Files changed (G03 only)

New:

- `frontend/web/src/app/(public)/games/page.tsx`, `[gameSlug]/page.tsx`, `[gameSlug]/play/[sessionId]/page.tsx`
- `frontend/web/src/components/games/game-shell.tsx`, `games-catalogue.tsx`
- `frontend/web/src/components/games/movers/movers-board.tsx`, `movers-game.tsx`, `movers-entry.tsx`
- `frontend/web/src/lib/games/catalogue.ts`, `movers.ts`, `use-game-availability.ts`
- `frontend/web/tests/games-movers.test.tsx`, `frontend/web/tests/fixtures/movers-engine.json`
- `frontend/e2e/tests/api-movers.spec.ts`
- `frontend/docs/GROOVELI_MOVERS_IMPLEMENTATION_REPORT.md`

Modified:

- `frontend/web/src/app/globals.css` — appended a "Grooveli Games" style block only (games layout, board art, controls, a games-scoped dialog centring rule).
- `frontend/web/src/lib/integration/registry.ts` — the `games` feature and `/games` route.
- `frontend/e2e/playwright.api.config.ts` — `api-movers.spec.ts` added to `testMatch`.

G02's files (`lib/games/hooks.ts`, the domain games modules, etc.) are used, not changed.

## 14. Backend and platform dependencies

1. **Availability.** The platform must set `puzzle` to `available` (`setAvailability`). It defaults to `coming-soon`, and creation is refused until then. Not done here; that is a platform-admin action.
2. **Rate limit.** 120 moves per minute per user. Single-step submission keeps most players under it, but a very fast player can hit 429; the UI pauses for `Retry-After`. Raising the limit, or a reviewed batching design, is a backend and product decision.
3. **Level names in the final result.** `solved` carries only level numbers, so the final table shows "Level n" rather than names. Names for past levels would need a backend field. The frontend does not copy the backend's level list.
4. **Hosted verification** is still to do: a real create, play, refresh and finish against the deployed API through the same-origin proxy, once availability is on.
5. **No mode in the payload.** Practice and solo-challenge can't be told apart after creation.

## 15. Controlled acceptance vs hosted verification

| Verified here (controlled) | Not verified (needs hosted backend) |
|---|---|
| Board mapping against real engine output for all six levels and a full solve | Real session creation, persistence and ownership checks on the deployed API |
| UI flows, payload shapes, `expectedSeq`, conflict, uncertain and rate-limit handling with a fake service and a browser-mocked API | Real latency, cold starts and throttling under load |
| API-mode production build in Chromium, desktop and mobile, with no network | The same-origin proxy against the real backend; cookies and sessions for real accounts |

The screenshots show controlled fixture states served by a browser-side mock, not hosted gameplay.

## 16. Final git status

Branch `Frontend-elsuraj`, HEAD `6eafbcd` (= `origin/main` at fetch). Nothing committed, pushed or deployed.

G03 entries (in addition to the unchanged G02 entries listed in `GAMES_FOUNDATION_REPORT.md`):

```
 M frontend/e2e/playwright.api.config.ts
 M frontend/web/src/app/globals.css
 M frontend/web/src/lib/integration/registry.ts
?? frontend/docs/GROOVELI_MOVERS_IMPLEMENTATION_REPORT.md
?? frontend/e2e/tests/api-movers.spec.ts
?? frontend/web/src/app/(public)/games/
?? frontend/web/src/components/games/
?? frontend/web/src/lib/games/catalogue.ts, movers.ts, use-game-availability.ts   (hooks.ts is G02)
?? frontend/web/tests/fixtures/
?? frontend/web/tests/games-movers.test.tsx
```

Other notes:

- The API-mode build rewrote `frontend/web/next-env.d.ts` to point at `.next-api`. That one line was put back, so the file is unchanged.
- Root `README.md` shows a change (closing code fence changed to four backticks, final newline removed) made at 14:02 during this session by something other than G03's commands. It was left untouched as owner work.
- Build outputs (`web/.next`, `web/.next-api`, `city/dist-api`) and `e2e/test-results` are gitignored.

**Stopping here for owner review before G04 (Chess and International Draughts).**
