# Ludo — Implementation Report (Assignment G05)

Date: 2026-12-10 · Scope: `frontend/` only · Status: implemented and verified with controlled fixtures; **not committed**. Waiting for owner review before G06 (Games Lobby and City Integration).

## 1. Repository baseline

| Item | Value |
|---|---|
| Branch | `Frontend-elsuraj` |
| HEAD | `6eafbcd` (feat(games): integration support for the frontend proxy) |
| Remote | `git fetch --all --prune` (no merge or rebase). `origin/main` = `origin/Frontend-elsuraj` = HEAD. |
| Backend changes since G04 | None. |
| Working tree at start | G02–G04 work uncommitted; the owner's one-line `README.md` change is preserved (untouched). |

The backend still does **not** expose:
- **Session mode, maximum player count or host:** none in the session payload. `maxPlayers` appears only in invitations.
- **Clock timestamp:** no server timestamp for clock synchronisation.
- **Abandonment over HTTP:** abandonment still comes only from the WebSocket gateway, after 60 s disconnected.

The Draughts engine defect from G04 is not touched.

## 2. Verified mechanics

Verified against `ludo.engine.ts`, `play.service.ts`, `games.service.ts` and `engines/index.ts`. Every rule below is also asserted by running the real engine (§11).

| Topic | What the source does |
|---|---|
| Player counts | 2–4 (`minPlayers 2`; `MAX_PLAYERS.ludo = 4`). |
| Colours | 2 players: red and yellow. 3: red, green, yellow. 4: all four (`seatsFor`). Players are shuffled (`randomInt`) before seats are dealt. |
| Turn order | Clockwise: red, green, yellow, blue, skipping colours that are out. |
| Practice | `engine.seats`, so all **four** colours, one account, no clock. There is no player-count option. |
| Matchmaking | Joins the oldest matchmaking table with room that doesn't include the caller or anyone they've blocked. Otherwise it opens a new table. It does not check whether the caller already waits at another table. |
| Automatic start | When the 4th player joins (`fillIfFull`). |
| Manual start | `POST /games/sessions/{id}/start`: any player at a matchmaking table; only the creator at an invite-friend table (403 otherwise); at least 2 players (409 otherwise). |
| Leaving | Only while waiting. The last player, or the creator of an invite-friend table, cancels it. |
| Dice | Server-side, `secureRandom`. `{action:"roll"}`, then `{action:"move", token: 0–3}`, both with `expectedSeq`. |
| Yard exit | Needs a 6; the token goes to position 0, its start square. |
| Safe squares | `[0, 8, 13, 21, 26, 34, 39, 47]` (start squares plus stars). Tokens share them; nothing is captured there. |
| Captures | Landing on a non-safe square sends **every** opponent token on it back to the yard. Own tokens can stack. |
| Extra roll | After a 6, a capture or reaching home. |
| Sixes | A third 6 in a row ends the turn (`passed: "three-sixes"`). Earlier moves stand. |
| No movable token | The turn passes by itself (`passed: "no-move"`). After a 6 the same player rolls again. |
| Positions | −1 yard; 0–50 loop steps from the colour's own start; 51–55 home column; 56 home (exact roll needed). |
| Elimination | Resigning or timing out with 2+ other players left: the colour is taken out (`out[seat] = loss`, tokens back to the yard), and play goes on. With only one other player, the game ends. |
| Results | `all-tokens-home` (first colour with four tokens home wins; everyone else loses) and `last-player-standing`. Also `resignation`, `timeout`, `abandoned` (WebSocket only) and, for practice, `resigned`. |
| Ranking | No finishing positions are recorded: win or loss per player only. |
| Draws | Not allowed (`drawsAllowed: false`). |
| Clock | 300 s + 5 s per action. Each roll and each move is an action. Only the seat to move runs; the server's sweep ends expired turns. |

The backend clarifications (2–4 players; red and yellow for two; four start automatically; two or three may start manually; anyone may start a matchmaking table; only the host an invite-friend table; minimum two) are all **confirmed** by the source.

## 3. Session modes and player count

- **Offered on the entry page:**
  - **Find players** (matchmaking).
  - **Practice** (all four colours, no clock, "no computer opponent").
- **Not offered:**
  - computer opponents (`solo-challenge` returns 400);
  - friend invitations, which wait for the G06 lobby (the page says so).
- **No player-count selector:** the backend accepts no such preference. Matchmaking tables seat up to four and can be started early from the lobby.
- **Duplicate prevention (shared with G04):**
  - **Find players** is disabled while you already wait at a Ludo table, or until your session list has loaded.
  - Creation is single-flight; a second click does nothing.
  - An unconfirmed creation refreshes your session list rather than retrying.

## 4. Waiting lobby and start permission

`components/games/multiplayer/waiting-lobby.tsx` is now the shared lobby. Chess and Draughts keep their exact G04 wording; Ludo adds:
- **Players:** the joined players as the server lists them, with "You" for the viewer. No host is inferred.
- **Capacity:** "A Ludo table seats up to 4". This is the game rule from source (`MAX_PLAYERS`), not a per-session capacity.
- **Colours:** "Colours are dealt at random when the game starts".
- **Start:** "Start now with N players", offered to every player once 2 or more have joined. The wording is neutral: "Anyone at a matchmaking table can start it. At a table a friend set up, only they can. Grooveli checks this when you press Start."
  - **403:** "Only the player who set up this table can start it. It also starts by itself when four players have joined."
  - **409:** the server's message is shown.
  - The lobby refreshes after either refusal.
- **No automatic start:** opening the page never starts a game; Start needs a click.
- **Transitions:**
  - Waiting → active is detected by polling: "The game has started. You play Green."
  - "Leave this game" returns you to `/games/ludo`.

**Limitation:** without `mode` and `hostPlayerId`, a non-host at an invite-friend table (reachable only through G06 or city links) can press Start and will get the refusal above.

## 5. Board topology and token mapping

`web/src/lib/games/ludo.ts` (pure, unit-tested):

- **`ludoTopology(board)`** accepts the server's board only if the classic cross can draw it:
  - loop 52;
  - home column 5;
  - home = loop − 2 + column + 1;
  - start squares that are distinct multiples of 13.

  Anything else shows "This Ludo board can't be drawn here: Grooveli sent …" rather than a wrong board.
- **Quarters:** each colour's quarter (yard, start arm, home column, centre triangle) comes from its start square ÷ 13. Red 0 → top-left quarter in canonical orientation.
- **Geometry:** the 13 loop cells, 5 home-column cells, 4 yard slots and 4 home slots are defined once for one quarter. The other quarters are rotations about the centre.
- **Token placement:** tokens are placed from the server's `squares` when the token is on the loop. `tokenPlace` checks that the server square equals `(start + position) mod 52` and throws if they disagree. Every token in every engine view (400+) is checked in tests. Relative positions are never used as board squares.
- **Orientation:** the board turns so the viewer's own yard sits bottom-left. Practice uses red.
- **Shared squares:** tokens on one loop or column square are fanned out and scaled down (2, 3, 4, or a 3 × 3 grid beyond that), never hidden. Each is announced as "sharing its square with N other tokens".
- **Colours out of play:** colours not in play are drawn grey with a hatch and no label. Colours taken out are left off the board; the server returns their tokens to the yard.

## 6. Visual design

The board is original vector art: an SVG under an HTML layer of token buttons.
- **Board:** four colour regions, yards with slots, the loop, home columns, centre triangles, and starred safe squares (white stars on coloured start squares).
- **Tokens:** shadow, rim and highlight, plus a white emblem per colour: red circle, green triangle, yellow square, blue diamond. Ownership therefore never depends on colour alone.
- **States:**
  - movable tokens have a pulsing ring and a token number badge;
  - the selected token lifts, with a gold ring;
  - the last-moved token has a dashed ring.
- **Accessibility details:** forced-colours and reduced-motion variants are included.
- **No external art:** no emoji, external art or new dependencies.

## 7. Dice

- **Roll button:** shown only when the server says it is your turn and `dice === null` (`dicePhase`). It sends `{action:"roll"}` with the seq on screen. In practice it reads "Roll for Red".
- **No overlapping actions:** a ref guard and the G02 runner refuse a second action, so a double click sends one request.
- **While waiting for the server:** the die shows a blank tumbling face (no pips). It is still under reduced motion.
- **The face only shows server values:** `dice` (the roll waiting to be used) or `last.roll`. Captions say what happened:
  - "You rolled 6";
  - "…but no token could move, so the turn passed";
  - "…a third 6 in a row, so the turn ended".

  The sixes count is shown from `sixesInARow`.
- **Failed or doubtful rolls:**
  - Conflict: the board refreshes and an explanation is shown.
  - Unconfirmed: "We couldn't confirm whether your roll was saved… check it before trying again". There is **no automatic re-roll**.
  - Rate limit: actions pause for the server's `Retry-After` (1–60 s).

## 8. Token interaction

- **Highlighting:** only tokens in the server's `movableTokens`, of the colour to move, controlled by the viewer, are buttons. Everything else is drawn but not interactive.
- **Board selection:** tap or Enter selects; the same again moves. Escape clears. The selection is keyed to the seq, so a newer position clears it.
- **Token list (the alternative):** four 44 px+ rows for the colour to move: "Token 2 · on the start square · Move", or "Can't move" (disabled). This is the comfortable input on phones, where board cells are about 26 px.
- **Payload:** `{action:"move", token}` with `expectedSeq`, one at a time.
- **Positions in words:** "Where every token is" lists every token in plain words.
- **No local rules:** captures, safe squares, extra turns and home arrival are only *described* from the server's `last`, never computed. Tokens move with a short CSS transition between accepted positions; the path is not invented.

## 9. Players, turns and controls

- **Player rows** follow the server's colour order and seat map, never `players` order (the e2e mock deliberately reverses it). Each row shows:
  - name, colour and "you";
  - tokens home (n of 4);
  - To roll, To move, Out, Left the game or Winner;
  - the seat clock.
- **Practice rows** say "You play this colour". No opponents are invented.
- **Turn status:** a colour chip plus text, for example "Your turn (Red): roll the dice" or "Grace Hopper (Green) is playing".
- **Announcements:** each new seq is announced through the live region, with the last action and whose turn it is. The result is announced too.
- **Disconnection:** no connection status is shown; HTTP gives none.
- **Resign:** reuses the G04 confirmation dialog, which is now centred globally.
  - With 3 or more players in play: "You are out of this game; the other players carry on without you."
  - With 2: "The other player wins this game."
  - Practice: "End practice game".
- **Players who are out:** they keep watching, are told so, and lose the Resign button. The backend would answer 409; `gameActions().resign` doesn't know about `out`, so the screen checks it.
- **No draw controls:** none are shown, because the engine disallows draws.

## 10. Synchronisation and results

- **No new sync code.** Ludo reuses `useGameSession` and `useGameActions` from G02 as they are:
  - polling every 2.5 s while waiting or active online;
  - paused in hidden tabs, backing off on errors and `Retry-After`;
  - practice refreshes after each action;
  - monotonic merging by seq;
  - single-flight actions with no replay;
  - account-keyed queries;
  - polling stops when the game finishes.
- **WebSocket:** stays off.
- **Results** come from the server's outcome map:
  - "You won", "You lost", "You were out of this game" (taken out earlier), "You left this game";
  - the winner is named, with the reason (all tokens home, last player standing, resignation, timeout, abandoned);
  - each player gets a badge: **Winner**, **Did not win**, **Out** or **Left the game**.
- **No invented extras:** no places, podium, XP or rewards.
- **Practice:** the account's outcome is a mixed-seat `draw`, so the winning colour is read from the tokens ("Red wins").

## 11. Engine fixtures

`web/tests/fixtures/ludo-engine.json` (49 KB) comes from a scratch vitest harness (outside the repo). It imported `backend/api/src/games/engines/ludo.engine.ts` at `6eafbcd` read-only and scripted the dice through the engine's own `random` argument. There was no database, no service and no backend edit.

| Fixture | Real engine output |
|---|---|
| `initial` | 2, 3, 4 players and practice (4 colours). |
| `two-player` (16 steps) | A pass with no movable token, a yard exit on 6, an extra roll, two red tokens stacked on the start square, three sixes ending the turn, ordinary moves. |
| `four-player` (24 steps) | Green stacks on its start square; red shares green's safe start square without capturing; red captures green on square 16 and rolls again. |
| `home-run` (100 steps; last 9 views kept, plus snapshots) | Home-column entry, home arrival on an exact roll with an extra roll, all four home, `all-tokens-home`. |
| `three-player` (20 steps) | Green, then yellow, taken out with `engine.eliminate` (what `play.service` calls on resign), ending in `last-player-standing`. |
| `errors` | The engine's own messages ("A token needs a 6 to leave the yard", "Roll the dice first", …). |

**Real versus simulated.** Board views (`colours`, `turn`, `dice`, `tokens`, `squares`, `movableTokens`, `sixesInARow`, `outColours`, `last`, `board`) and seat outcomes are engine output. Everything else is a simulated lifecycle built the way `play.service.ts` and `games.service.ts` build it:
- seats, seq, clocks, `out` and per-player outcomes;
- lobby, start and leave;
- seat dealing — in join order here; the backend shuffles.

**Engine defects found:** none. Every rule asserted in the harness matched the source.

## 12. Tests and builds

| Check | Result |
|---|---|
| `web/tests/games-ludo.test.tsx` | **32 new tests**: topology, closed loop path (diagonal only at the 4 inner corners), every token category, server-square agreement across all views, shared squares, orientation, last-action text, 2/3/4-player and practice boards, seat map versus player order, roll once with seq, die only from the server, movable tokens and payloads, token list, waiting on other turns, passes and three sixes, poll updates and monotonic merge, selection cleared by a newer seq and by Escape, conflict, unconfirmed and rate limit, engine refusal text, resign wording for 2 and 3+, players taken out, results, lobby (count, no start under 2, neutral start, refusal, automatic start, leave), mock mode and signed out, unsupported topology, entry page, routes. |
| Web suite | **30 files, 374 tests pass** (342 before). `tsc --noEmit` clean; `eslint src tests` clean. |
| Domain suite | 249 pass (5 skipped, unchanged). No domain changes. |
| Normal production build (`NEXT_PUBLIC_DATA_MODE=mock`) | Pass. |
| API-mode build (`e2e/scripts/build-api-mode.mjs`) | Pass. |
| Playwright, `api-ludo.spec.ts` | **5 tests, plus the mobile test again in the mobile project: 6 pass.** See below. |
| Regressions | Movers 4 (+2 mobile), Chess and Draughts 4 (+1 mobile), applications and career (dialog centring): all pass. **19/19.** |

The Playwright tests use separately signed-in browser contexts and one shared mock:
- **Two players:** matchmaking, a refused second lobby, manual start, all 16 recorded actions made from the right account, both board and token-list input, and every action seen by the other page through polling only. The account not on turn has no die and no token buttons, and nothing was ever sent for a colour an account doesn't hold. No WebSocket and no city or Three.js requests.
- **Four players:** the table started by itself, nobody pressed Start; shared safe square and capture seen by everyone.
- **Three players:** started early; one resigns through the centred dialog and the rest play on; last player standing.
- **Endgame and switch:** home column, final result, maintenance switch.
- **Phone practice:** no sideways scrolling; die and token buttons at least 44 px.

Updated earlier expectations, all intentional G05 changes:
- `games-movers.test.tsx`: Ludo no longer 404s, and the catalogue links Ludo.
- `games-chess-draughts.test.tsx`: the route test now 404s Pool instead of Ludo.
- `api-movers.spec.ts`: "Ready to play" ×4.

## 13. Responsive, accessibility and performance

- **Desktop:** the board is up to 680 px, capped to the viewport height, with the die, controls and players beside it.
- **Phone (Pixel 7):** the board fits the width, the die and token list are full width, and there is no horizontal overflow.
- **Accessibility:**
  - token buttons have descriptive labels;
  - the board group has a text summary per colour;
  - there are live announcements, visible focus, emblem shapes, forced-colours and reduced-motion styles.
- **Not claimed:** full WCAG compliance has not been audited. Board token buttons are small on phones; the token list is the intended alternative there.
- **Bundle:**
  - `/games/[gameSlug]` 221 → 226 kB first load;
  - play route 222 → 230 kB;
  - `/games` unchanged at 198 kB;
  - none of the 15 play-page and 14 entry-page client chunks contains Three.js.

## 14. Screenshots

`frontend/e2e/visual/out/g05-ludo/` is gitignored and holds controlled fixtures only; it does not show hosted gameplay. Files:
- `ludo-entry`, `ludo-waiting`;
- `ludo-two-player`, `ludo-three-player`, `ludo-four-player-desktop`, `ludo-mobile` (mobile project);
- `ludo-dice-result`, `ludo-token-selection`, `ludo-shared-square`, `ludo-home-column`;
- `ludo-result`, `ludo-resign-dialog`, `ludo-unavailable`.

Each file name ends with `-desktop-chromium.png`, except the mobile one.

## 15. Files

**New**
- `web/src/lib/games/ludo.ts`
- `web/src/components/games/ludo/ludo-board.tsx`, `ludo-dice.tsx`, `ludo-screen.tsx`
- `web/src/components/games/multiplayer/waiting-lobby.tsx` (the lobby, moved out of `match-game.tsx` and extended)
- `web/tests/games-ludo.test.tsx`, `web/tests/fixtures/ludo-engine.json`
- `e2e/tests/api-ludo.spec.ts`
- `docs/LUDO_IMPLEMENTATION_REPORT.md`

**Changed (shared, behaviour preserved for Chess and Draughts)**
- `web/src/lib/games/multiplayer.ts`: clock helpers take any seat or session.
- `web/src/components/games/multiplayer/match-parts.tsx`:
  - `SeatClock`;
  - `SyncStatus` for any session, with lobby wording;
  - `MatchActions` with optional flip and `resignNote`;
  - `MatchResultCard` with children.
- `web/src/components/games/multiplayer/match-game.tsx`: shared lobby, Ludo branch.
- `web/src/components/games/multiplayer/multiplayer-entry.tsx`: Ludo copy, hero and session lines.
- `web/src/lib/games/catalogue.ts`: Ludo playable.
- `web/src/app/(public)/games/[gameSlug]/page.tsx` and `…/play/[sessionId]/page.tsx`.
- `web/src/app/globals.css`: Ludo styles appended.
- Tests and config listed in §12, plus `e2e/playwright.api.config.ts`.

**Not changed:** backend, domain, city, README, Movers code.

## 16. Backend issues and dependencies

1. **No `mode`, `maxPlayers` or `hostPlayerId` on sessions.** Start can't be shown only to permitted players; a non-host at an invite-friend table gets a 403. *Asked:* add `mode`, `maxPlayers` and `hostPlayerId` (or `canStart`) to the session payload.
2. **Matchmaking ignores your existing waiting table.** A second call opens or joins another table. The frontend prevents this; a direct API client could still do it.
3. **`out` doesn't say why.** Resigning and timing out both record `loss`, so the page says "resigned or ran out of time".
4. **No server timestamp on clocks.** Countdowns between polls are estimates.
5. **Abandonment needs the WebSocket.** It stays off, so a player who vanishes is only removed when their clock runs out. The server's sweep does this, and it works over HTTP.
6. **Intermediate actions are not shown.** Polling every 2.5 s shows the latest `last` only. Another player's roll and move between two polls appear as one move. `GET /games/sessions/{id}/moves` could feed a full activity log later; it is not used, to keep request volume low.
7. **No finishing places.** The game ends when the first player is home. If a ranking is wanted, it is a product decision for the backend.
8. **Platform switch.** Ludo is `coming-soon` until a platform admin enables it (`PUT /platform/games/ludo`). That is the owner's decision, and nothing here does it.

## 17. Readiness

**Ludo is ready for owner review and for a hosted trial once a platform admin enables it.**

Covered by controlled acceptance:
- 2-, 3- and 4-player play;
- practice;
- the lobby and manual and automatic start;
- server dice and token moves;
- captures, safe squares, extra rolls and three sixes;
- home and results;
- resignation and elimination;
- HTTP sync between separately signed-in accounts;
- phone layout.

All of this was against real engine positions and a simulated lifecycle. **No hosted gameplay was verified**: no hosted API was contacted, and real multiplayer acceptance (random seating, live dice, clocks, timeouts, concurrency on Render) remains to be done against the hosted backend.

## 18. Final Git status

All G02–G05 work is uncommitted. The tracked files modified are the same set as at the start of G05: `README.md` (the owner's line only), plus the G02–G04 files. Everything new in G05 is untracked under `frontend/` (`web/src/components/games/`, `web/src/lib/games/`, `web/tests/`, `e2e/tests/`, `docs/`). `next-env.d.ts` is unchanged. Nothing was committed, pushed or deployed.
