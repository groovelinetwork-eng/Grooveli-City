# G04: Chess and International Draughts implementation report

Assignment G04 · 2026-12-10 · branch `Frontend-elsuraj` · frontend only. Nothing has been committed, pushed or deployed.

## 1. Summary

Chess and International Draughts are now playable on the web at `/games/chess` and `/games/international-draughts`. Both run on the G02 foundation (domain services, sync and hooks) and the G03 shell. Each has:

- an entry page;
- matchmaking and practice;
- a waiting lobby that becomes the board when the server starts the game;
- a responsive SVG/CSS board, oriented to the player's own side;
- move input that uses only the server's `legalMoves`;
- promotion and capture-route choices;
- clocks, draw and resign controls, move history and results;
- HTTP polling sync.

The global dialog centring problem is fixed with one CSS rule, and the G03 games-only workaround is removed.

Verification:

- **Web:** 342 tests in 29 files pass, including 41 new G04 tests.
- **Domain:** 249 tests pass (no domain changes).
- Typecheck and lint are clean.
- Both production builds pass, in mock mode and API mode.
- **Playwright (API mode, backend mocked in the browser):** 13 tests pass. These cover the G04 spec with two signed-in browser contexts, the Movers regression, and dialog-centring checks added to two existing journeys.

Nothing was run against the hosted backend.

## 2. Baseline

| Item | Value |
|---|---|
| Branch | `Frontend-elsuraj` |
| HEAD | `6eafbcd feat(games): integration support for the frontend proxy` |
| `origin/main` after `git fetch` (no merge or rebase) | `6eafbcd`: no new backend commits or contracts |
| Working tree at start | G02 and G03 changes, plus the owner's `README.md` change |
| `README.md` | Left untouched: still a 1-line diff, as found |

No new contract affects modes, metadata, legal moves or sync. The session payload is still `sessionId, gameId, status, players, state`. There is **no `mode`, `maxPlayers` or `hostPlayerId`** (checked in `games.service.ts` `toApi`).

## 3. Backend mechanics verified (read-only source, G04-01)

| Area | What the backend does | How the frontend handles it |
|---|---|---|
| Modes | `practice`: active at once, one player holds both seats, no clock, no draws. `matchmaking`: joins the oldest waiting lobby (excluding self and blocked users) or opens a new one. `invite-friend`: needs the invitations inbox (G06). `solo-challenge`: 400 (no bots). | Offers matchmaking and practice only. Invite-friend is mentioned as "arrives with the Grooveli Games lobby". No computer opponent is offered or implied. |
| Seats | Randomly assigned when the game activates. Default clock 600 s with no increment. | Ownership comes from `play.seats` and `play.yourSeats` only, never from the order of `players`. |
| Start | `start` returns 409 for chess and checkers: the game starts by itself when every seat is filled. | No start button. The waiting lobby polls, and becomes the board when the status turns `active`. |
| Leave | Allowed only while waiting. Active games must be resigned instead. | Leave is shown only in the waiting lobby. |
| Moves | `expectedSeq` mismatch → 409 CONFLICT. Wrong turn → 409 NOT_ALLOWED_IN_STATE. Illegal move → 400 with the engine's message. | Every move carries the seq of the position on screen. Each of these cases has its own message (§7). |
| Chess `legalMoves` | One entry per promotion piece. Empty when the game is over. | Used for hints, the promotion dialog and the move list. A fallback exists for backends without it (§5). |
| Draughts `legalMoves` | `{from,to,takes[]}`. `takes` is matched as a set. Ambiguous routes are refused without `takes`. | `takes` is sent only when routes share from and to (§6). |
| Draws | Refused in practice. Repeat offer → 409. You can't answer your own offer. Acceptance ends the game with reason `agreement`. | Controls appear only when `gameActions` allows them (§8). |
| Resign | No `expectedSeq`. Practice gives outcomes `{}` with reason `resigned`; otherwise reason `resignation`. | Resign always asks for confirmation (§8). |
| Clocks | `clocksMs` is computed at response time; there is no server timestamp. A 5 s sweeper ends timed-out games. | Local countdown for display only (§8). |
| Abandonment | Only through the WebSocket, which stays off. | Results are rendered if one arrives. |
| Move log | `GET /moves` exists. | Not needed: history comes from the view's `san` and `notation`. |

## 4. Modes and the entry pages (G04-02)

The `/games/{slug}` page for chess and draughts renders `MultiplayerEntry`. It shows:

- the description, the rules in brief and "Ways to play";
- the availability panel, which follows the platform catalogue exactly as Movers does (mock mode, checking, unavailable, coming soon or maintenance, sign-in);
- **Your games**: waiting and active games for this game, with "Open lobby" or "Continue". These are how a game is restored after a reload or a return visit;
- **Find an opponent**: one request, locked against double clicks;
- **Practice on your own**: same locking.

International Draughts copy says it is the 10×10 game, not 8×8 American Checkers.

**Duplicate prevention.** The backend's matchmaking opens a *second* lobby if a waiting player clicks again. So "Find an opponent" is disabled while you already wait in a lobby for that game, and also until the list has loaded. A start whose outcome is unknown refreshes the list instead of retrying.

**Play route.** `/games/{slug}/play/{sessionId}` now serves chess and international-draughts. Ludo, Pool, unknown slugs and malformed ids still return 404 without making a request. The slug `checkers` is not a route; the public slug is `international-draughts`.

**Waiting lobby.** It uses neutral copy ("Waiting for an opponent… starts by itself… colours are drawn at random"), because the payload doesn't say whether this is a matchmaking or an invite lobby. It also shows:

- the player count;
- the pending time control, if the server sent one;
- **Leave this game**, which goes back to the game page;
- a polling-error retry.

A cancelled session shows "This game was cancelled before it started".

## 5. Shared multiplayer components (G04-03)

| Module | Contents |
|---|---|
| `lib/games/multiplayer.ts` (pure helpers) | `viewerSides`, `bottomSide` (own side at the bottom; White when you hold both seats or none; plus a local flip), `seatPlayer` (by seat map), `sideToMove`, `viewerMoves`, `turnText`. Clocks: `formatClock`, `displayClockMs`, `incrementText`. Results: `summariseResult`. Errors: `actionFeedback`. Chess and draughts presentation helpers. |
| `components/games/multiplayer/match-parts.tsx` | `PlayerPanel` (swatch, name or "you", To-move badge, draw-offer note, clock), `ClockFace`, `SyncStatus`, `MoveHistory`, `MoveListPicker`, `MatchActions` (draw offer, accept, decline; resign with a confirmation dialog; flip), `MatchResultCard`. |
| `components/games/multiplayer/match-game.tsx` | Mock gate → sign-in gate → load and availability errors → waiting lobby, cancelled, or board screen. The board screen is the G03 `GameShell` with a player panel above and below the board. |
| `components/games/board/board-nav.ts` | Roving-focus keyboard navigation shared by both boards. |
| `components/games/game-gates.tsx` | Sign-in gate and load-error views for multiplayer screens. Movers keeps its own copies, unchanged. |

Chess and Draughts share every one of these. Only the board and its move input differ. The puzzle (Movers) is separate and its behaviour is unchanged.

## 6. Chess (G04-04, G04-05)

**Board.**

- An 8×8 grid of 64 buttons, drawn from the server FEN (`parseChessFen`).
- Original SVG pieces, all six types in both colours. White pieces are pale with a dark outline; Black pieces are dark with a pale inner line. No emoji, fonts or external art.
- Rank and file coordinates.
- Marks for the selected square, legal destinations (dot) and captures (ring), drawn from `legalMoves` only. Also the last move, and check: a red glow on the king plus a text badge, "Check: Black's king is attacked."
- Oriented to the player's side.

**Input.**

1. Select a piece of the side to move that the viewer controls.
2. Its server destinations are marked; choose one.
3. If the server lists several promotion pieces, a dialog offers them (Queen, Rook, Bishop, Knight, Cancel).
4. One POST: `{from,to,promotion?}` with `expectedSeq`.

**Safety.**

- A selection, or an open promotion dialog, made on an older seq is dropped when a newer position arrives, and the player is told.
- The board is locked while an action is in flight, during a rate-limit cooldown, and when the game isn't active.
- Clicks on the opponent's turn do nothing.

**Not simulated.** Castling, en passant, promotion and captures are never computed locally. The board shows whatever FEN the server returns. Fixture tests confirm the king on g1 after castling, the pawn on d5 removed after en passant, and the queen on a8 after promotion.

**Fallback when `legalMoves` is absent** (backends from before "(new)" in ANSWERS.pdf):

- no hints are drawn, and a notice explains why;
- any piece of the side to move can be selected;
- promotion is asked for when a pawn reaches the last rank;
- the server validates every move.

## 7. International Draughts (G04-06, G04-07)

**Board.**

- 10×10, with only the 50 dark squares interactive. Each shows its number, 1–50 (`draughtsSquareToCell`).
- Oriented: White at the bottom for White, practice or both seats; rotated 180° for Black.
- Men are discs. Kings carry a crown, so they can be told apart without colour, and are named "king".
- **Compulsory capture:** a banner ("Capture required…") and a dashed ring on the pieces that may take.
- **Last move:** from and to squares are marked, and squares captured on the last move get a red ×.

**Input.**

1. Select a movable piece; its destinations come from `legalMoves`.
2. If one route reaches the chosen square, send `{from,to}`.
3. If several routes with *different* captured sets share from and to, a "Choose a capture route" dialog lists them ("3x5 — taking 3 pieces on 8, 18, 10"). Focusing or hovering a route marks its squares on the board. The chosen route's actual `takes` is sent.

Individual jumps are never sent. Mandatory and maximum capture are enforced only through the server's list. Promotion is rendered from the returned FEN.

**Backend limitation found.** The real engine sometimes lists two routes with the **same from, to and captured set**, visited in a different order. Fixture evidence: seed 5, ply 57, 19→39. The engine then refuses that capture **even with `takes`**: "More than one capture route goes from 19 to 39…".

The frontend shows such routes as one choice. It sends `takes`, and shows the server's refusal if one comes back. If that capture is the only legal move, the game can't continue. This needs a backend fix (§16).

## 8. Sync, clocks, draws and results (G04-08 to G04-11)

**Sync** uses the G02 hooks unchanged:

- waiting and active online sessions poll every 2.5 s, with backoff that honours Retry-After;
- polling pauses in hidden tabs and refreshes on focus or reconnect;
- polling stops when the game is finished or cancelled; practice doesn't poll;
- queries are user-scoped, and late answers from a previous account are dropped by the epoch guard;
- positions only move forward (`pickNewerSession`, tested);
- actions are single-flight, cancel any in-flight poll first, and are never resent.

Outcomes are handled as follows:

| Outcome | What the player sees |
|---|---|
| Conflict | The board is refreshed, with "The game moved on before your move arrived, so it was not played." |
| Unconfirmed | The board is refreshed, with "We couldn't confirm whether your move was saved… check it before trying again." Nothing is resent. |
| Refused | The engine message, e.g. "That move was not accepted: Illegal move e2-e5", or "It isn't your turn". |
| Rate limit | A cooldown based on Retry-After (1–60 s). |

Every new move is announced, whoever played it ("White played Nf3. Your move."). So are results.

**Clocks:**

- shown only when the server sends `clocksMs` (practice has none);
- only the side to move counts down, from the response's receive time, with a 250 ms interval that stops in hidden tabs. There is no per-frame loop;
- a clock at 0 reads "Waiting for Grooveli to confirm the time". The frontend never declares a timeout or a winner;
- the increment is shown as sent. The starting time isn't in the payload, so it isn't invented.

**Draws:** offer, accept and decline appear only when `gameActions` allows them. That excludes practice, your own pending offer, and finished games.

**Resign:** always confirmed in a dialog. In practice the button reads "End practice game", and the copy says it isn't counted as a win or loss.

**Results** come from `play.result`:

- win, loss, draw and abandonment, each with a reason sentence (checkmate, stalemate, repetition, 50/25/16-move rules, insufficient material, timeout, timeout-vs-insufficient-material, agreement, resignation, abandoned, no-moves);
- an account holding both seats (practice) is told which colour won, never "you won", because the server collapses its outcome to a draw;
- no XP, ratings, rewards or leaderboards.

**History:** chess SAN and draughts notation ("32-28", "28x19"), in server order and paired by move number. The list is scrollable and focusable, with a label giving the count. There is no replay and no captured-piece inventory.

## 9. Global dialog centring (G04-12)

**Cause.** The global reset `* { margin: 0 }` removes the browser's `margin: auto` from `<dialog>`. Every modal opened with `showModal()` therefore sat in the top-left corner. Every web dialog uses the shared `Dialog` widget; there are no drawers or anchored overlays.

**Fix.** One rule next to the `dialog.dialog` styles in `globals.css`:

```css
dialog:modal { margin: auto; }
```

It applies to modal dialogs only; a non-modal `<dialog open>` keeps its normal flow position. The G03 workaround `.game-page ~ dialog.dialog:modal` was removed.

**Regression coverage:**

- a vitest check of the CSS: the reset is still present, the rule exists, and the override is gone;
- a Playwright check (`tests/support/dialog-centring.ts`) that left/right and top/bottom gaps differ by at most 2 px. It runs on the chess promotion and resign dialogs, the draughts capture-route dialog, and two existing pages: the **job application** dialog (`api-applications.spec.ts`) and the **skill challenge** dialog (`api-career.spec.ts`).

## 10. Engine fixtures (G04-15)

`web/tests/fixtures/chess-engine.json` and `draughts-engine.json` were generated by running the **real backend engines** read-only from a scratch vitest harness. They come from `backend/api/src/games/engines/*.engine.ts` at `6eafbcd`, using chess.js and the vendored draughts.js. No database or backend service was used, and no backend files changed.

- **Chess:** opening, capture, castling, en passant, promotion (with q/r/b/n choices), check, checkmate, stalemate, threefold repetition. Also the engine's error texts.
- **Draughts:** opening, mandatory capture, multi-capture, ambiguous paths, king promotion, king move, finished (no-moves). Also the identical-route-set limitation, found by seeded random playouts, and the error texts (ambiguous route, must capture).

**What is real and what is simulated.** Board views (FEN, turn, check, SAN or notation, legalMoves, lastMove) are engine output. Seats, seq, clocks, draw offers, lifecycle status and result mapping are a simulated lifecycle, built the way `play.service.ts` builds them. Both test suites state this.

## 11. Tests (G04-16)

**`web/tests/games-chess-draughts.test.tsx`: 41 tests.**

| Group | What it checks |
|---|---|
| Parsing and fixtures | Every engine FEN; castling, en passant and promotion results; draughts FEN formats; the 50 dark squares. |
| Pure helpers | Orientation and flip; seat ownership by seat map; clocks; result summaries (player, practice, draw, abandoned, timeout-vs-material); route de-duplication and payloads; action messages. |
| Chess screen | Orientation; legal-move marks; payload with seq; opponent's turn sends nothing; promotion choose and cancel; promotion dropped on a newer seq; check; conflict, unconfirmed, rate limit; poll update and no going back to an older seq; draw offer, accept and confirmed resign; practice; final result; clock at zero; move list; keyboard. |
| Draughts screen | Numbering and orientation for both sides; compulsory capture with a payload without `takes`; route choice with preview and `takes`; king crown; notation and result. |
| Lifecycle and gates | Waiting → active; leave; cancelled; not found; wrong game; mock mode and signed-out (no requests); user-scoped cache. |
| Entry pages | Single matchmake on a double click; no second lobby while waiting; practice; 10×10 copy; no computer or invite buttons; platform switch and mock mode. |
| Routes and dialogs | Routes and 404s; the dialog CSS rule. |

**Updated G03 expectations** (behaviour that G04 changes on purpose):

- `games-movers.test.tsx`: the catalogue now links Chess and International Draughts, and the chess play route no longer returns 404. Ludo and Pool still do.
- `api-movers.spec.ts`: "Ready to play" now appears three times.

**`e2e/tests/api-chess-draughts.spec.ts`** (API-mode build, backend mocked in the browser). One in-memory mock is shared by two independent browser contexts, signed in as `u1` and `u2`. A move reaches the other page only through that page's own polling. The mock replays recorded engine runs. It checks turn ownership and `expectedSeq` like the backend, and refuses anything else. It is a controlled fixture, not a game server, so **this is not a real multiplayer acceptance test**.

| Test | What it covers |
|---|---|
| Chess, two contexts | Entry, matchmaking with a double click (one request), the waiting lobby, the second account joining, the lobby turning into the board, each account's own orientation, the non-moving side blocked (no request sent), e4 and e5 synced both ways, and the exact payloads with seq. |
| Chess, single context | Promotion dialog (centred) → queen; check; resign dialog (centred) → Keep playing; final checkmate result. |
| Draughts, two contexts | Entry, the opening synced both ways, compulsory capture, the capture shown on the opponent's board, the route dialog (centred) with the chosen `takes`, a king, the final result. |
| Phone and desktop, `@mobile` | Both boards fit the width without sideways scrolling; chess squares are at least 36 px; a draughts move played through the move list. |

**Full API-mode run:** the G04 spec plus Movers, applications and career: 13/13 pass.

## 12. Builds and performance

- **Web:** typecheck, lint and all 342 tests pass.
- **Mock-mode `next build`:** passes. Route sizes (first-load JS):
  - `/games`: 198 kB
  - `/games/[gameSlug]`: 221 kB
  - `/games/[gameSlug]/play/[sessionId]`: 222 kB
- **API-mode build** (`.next-api`): passes with the same sizes. `next-env.d.ts`, which the build rewrites, was restored afterwards with its original CRLF line endings.
- **Bundle check:** no chunk of the games routes contains Three.js or React Three Fiber code (client reference manifests searched). No new dependencies.
- **Rendering cost:** pieces are memoised SVGs, and there are no per-frame loops. Only the running clock re-renders, four times a second, and only while the tab is visible. Unrelated city performance tests were not run.

## 13. Responsive and accessible (G04-13)

**Layout.**

- **Desktop:** the board column is capped at 680 px and at the viewport height, with player panels above and below. The side column holds sync status, actions and history.
- **Phones:** the layout stacks. The board fits the width; a chess square is about 48 px on a Pixel 7.
- **Draughts on phones:** squares can't reach 44 px on a 10×10 board at phone width, and the board is not enlarged past the viewport. Instead, **"Choose a move from a list"** gives every legal move in a native select (also offered for chess). The promotion and route dialogs use full-size buttons of at least 44 px.

**Accessibility.**

- One tab stop per board; arrow keys, Home and End move between squares; Enter or Space selects; Escape clears.
- Visible focus rings.
- Each square has a label ("e4, White pawn, last move"; "Square 28, White man, must capture"); the selected square uses `aria-pressed`.
- A polite announcer reports selections, moves, turns and results.
- Check, compulsory capture and results are stated in text, so nothing depends on colour alone.
- Forced-colours fallbacks; the lobby pulse stops under reduced motion.

This is a careful implementation, **not a claim of full WCAG compliance**. It has not been audited with screen readers.

## 14. Errors and policy (G04-14)

The game screens cover:

- the platform switching a game off, or putting it into maintenance;
- sign-in, expired and unavailable sessions;
- forbidden or missing games, and a link to the wrong game;
- waiting, cancelled and finished games;
- illegal moves, turn refusals, conflicts and rate limits;
- network loss, timeouts and service unavailability.

Mock mode shows a demo notice. It never fabricates a playable game and makes no requests. Pool stays "Coming soon", and Ludo has no web board (G05).

## 15. Screenshots (section 20)

Saved in `frontend/e2e/visual/out/g04-chess-draughts/` (gitignored, local evidence). Each file name ends with the Playwright project, `-desktop-chromium` or `-mobile-chromium`.

| Game | Screenshots |
|---|---|
| Chess | `chess-entry`, `chess-waiting`, `chess-active-desktop`, `chess-active-mobile` (mobile-chromium), `chess-legal-moves`, `chess-promotion`, `chess-check`, `chess-resign-dialog`, `chess-result` |
| International Draughts | `draughts-entry`, `draughts-active-desktop`, `draughts-active-mobile` (mobile-chromium), `draughts-mandatory-capture`, `draughts-capture-routes`, `draughts-king`, `draughts-result` |
| Dialog centring on existing pages | `dialog-applications-apply-desktop-chromium`, `dialog-career-challenge-desktop-chromium` |

## 16. Backend dependencies and open points

1. **Identical capture-route sets** (§7). The draughts engine refuses a capture when two listed routes take the same pieces in a different order, even with `takes`. If that is the only legal move, the game is stuck. Suggested fix: de-duplicate `legalMoves` by `(from, to, set of takes)`, or accept the first matching candidate.
2. **No `mode`, `maxPlayers` or `hostPlayerId` in the session payload.** Lobby copy stays neutral, and the frontend can't tell a matchmaking lobby from an invite lobby.
3. **Matchmaking can open a second lobby for the same player.** The frontend disables the button while one is waiting; a server-side guard would be safer.
4. **No server timestamp for clocks.** The countdown is based on receive time, so it can drift by network latency between polls.
5. **Abandonment needs the WebSocket, which is off.** A vanished opponent's game only ends when their clock runs out. Practice has no clock and ends only by resignation.
6. **Invite-friend needs the invitations inbox** (G06). It is not offered as a working flow.
7. **Chess `legalMoves`** is "(new)" per ANSWERS.pdf. A safe fallback exists for older deployments.
8. All of this was verified against controlled fixtures only. **Hosted acceptance** with two real accounts is still to be done by the owner.

## 17. Readiness

- **Chess:** functionally complete for review in a controlled environment. Tests cover every brief scenario against real engine positions and a simulated lifecycle; it builds in both modes; screenshots are captured. It has not been tested against the hosted backend or with real concurrent players.
- **International Draughts:** functionally complete for review in a controlled environment, on the same terms as Chess, with one backend caveat: the identical-route-set refusal (§16.1) can block a game in rare positions until the backend is fixed. Not tested against the hosted backend.

## 18. Files

**New:**

- `web/src/lib/games/multiplayer.ts`
- `web/src/components/games/board/board-nav.ts`
- `web/src/components/games/game-gates.tsx`
- `web/src/components/games/chess/chess-pieces.tsx`
- `web/src/components/games/chess/chess-play.tsx`
- `web/src/components/games/draughts/draughts-play.tsx`
- `web/src/components/games/multiplayer/match-parts.tsx`
- `web/src/components/games/multiplayer/match-game.tsx`
- `web/src/components/games/multiplayer/multiplayer-entry.tsx`
- `web/tests/games-chess-draughts.test.tsx`
- `web/tests/fixtures/chess-engine.json`
- `web/tests/fixtures/draughts-engine.json`
- `e2e/tests/api-chess-draughts.spec.ts`
- `e2e/tests/support/dialog-centring.ts`
- this report

**Modified:**

- `web/src/lib/games/catalogue.ts`: chess and checkers are web-playable; draughts tagline.
- `web/src/app/(public)/games/[gameSlug]/page.tsx`
- `web/src/app/(public)/games/[gameSlug]/play/[sessionId]/page.tsx`: chess and draughts; per-game metadata.
- `web/src/app/globals.css`: global dialog fix, override removed, board and match styles.
- `web/tests/games-movers.test.tsx`: 2 expectations.
- `e2e/tests/api-movers.spec.ts`: 1 line.
- `e2e/tests/api-applications.spec.ts`, `e2e/tests/api-career.spec.ts`: centring check.
- `e2e/playwright.api.config.ts`: `testMatch`.

**Unchanged:** domain, backend, city, `README.md`, Movers gameplay code.

## 19. Final git status

The working tree is uncommitted. It holds the G02 and G03 changes as before, plus the G04 files above. `README.md` still carries only the owner's 1-line change. `frontend/web/next-env.d.ts` is identical to HEAD. Nothing was staged, committed or pushed.

G05 (Ludo) waits for owner review.
