# Games integration assessment

- **Date:** 2026-12-09
- **Type:** read-only source assessment. No implementation, backend changes, database operations, hosted requests, merges or commits.
- **Audience:** project owner, frontend and backend leads

**How to read this report.** Each statement is marked as one of:
- **[Verified]**: read in source at the cited `path:line` (paths are relative to the repository root);
- **[Recommendation]**: a proposal;
- **[Assumption]**: inferred, not verified.

Nothing here claims the games are deployed. The hosted backend was not contacted.

---

## 1. Repository baseline and relevant commits

| Item | Value |
| --- | --- |
| Branch | `Frontend-elsuraj` |
| HEAD | `58751c1892fa4ca66cc4d43ff7acc79bce9a80e1` |
| `origin/main` (after `git fetch --all --prune`) | `58751c1` (identical to HEAD; nothing to merge) |
| `origin/Frontend-elsuraj` | `e393a84`, contained in HEAD |
| Working tree | Clean (no modified or untracked files before this report) |

**Game commits on `origin/main` (2026-12-09)**

| Commit | Content |
| --- | --- |
| `dc378b2` feat(games): playable chess, draughts, Ludo and puzzle backends | 31 files, +4,922 / −41. Covers engines, `PlayService`, `GamesGateway` (WebSocket), 5 new REST operations, `GameMove` migration, the `chess.js` 1.4.0 dependency, vendored `draughts.js` (MPL-2.0) and 3 new e2e spec files. |
| `52eafcc` "Built playable chess, draughts, Ludo and puzzle backends" | Despite the title, it only changes mail: an optional `RESEND_API_KEY` and Resend support in `mail.service.ts`. No game code. |
| `58751c1` docs(games) | The Swagger "Games" tag lists the playable games. |

The previous game-related frontend commit is `d11dbfe` (2026-11-14), which added the Games Hub at Grooveli Plaza (3D environment and information panels only).

**Preservation.**
- No landing page video background exists in the repository: none in `frontend/web/src/app/(public)/page.tsx` or `globals.css`, no video files in `web/public`, and no stashes. Nothing was altered.
- **Side effect, disclosed:** running the read-only `pnpm --filter @grooveli/frontend-domain api:check` triggered pnpm's automatic dependency verification. Because `pnpm-lock.yaml` had changed on main, it installed `chess.js@1.4.0` into `node_modules` and re-ran the backend `prisma generate` postinstall. No tracked file changed (`git status` was empty afterwards), and no dependency was added by this assessment.

## 2. Game inventory

Five game ids exist: `chess`, `checkers`, `ludo`, `pool`, `puzzle`. Four have engines.

| Id | Actual name | Engine | Players | Source |
| --- | --- | --- | --- | --- |
| `chess` | Chess | `chess.js` 1.4.0 (BSD-2-Clause) | 2 | `backend/api/src/games/engines/chess.engine.ts` |
| `checkers` | International draughts (10×10, FMJD rules). The frontend catalogue calls it "Checkers". | Vendored `draughts.js` at commit `76501310…`, with one marked change | 2 | `backend/api/src/games/engines/draughts.engine.ts`, `engines/vendor/draughts.js:5-6` |
| `ludo` | Ludo | Backend's own engine | 2–4 | `backend/api/src/games/engines/ludo.engine.ts` |
| `puzzle` | Grooveli Movers: a box-pushing puzzle with 6 original levels ("First Delivery" to "Market Day") | Backend's own engine | 1 | `backend/api/src/games/engines/puzzle.engine.ts:5,19-25` |
| `pool` | 8-Ball Pool | **None** | (2) | `engines/index.ts:8-13` registers no pool engine. `backend/README.md:188,210`: "pool sessions can start but nothing finishes them yet". "Still to build". |

[Verified] Engines are registered at `backend/api/src/games/engines/index.ts:8-13`. Default clocks are at `index.ts:16-23`:
- chess and draughts: 600 s, no increment;
- Ludo: 300 s plus 5 s per action;
- puzzle: no clock.

## 3. Backend implementation status

**Shared referee** (`backend/api/src/games/play.service.ts`) [Verified]:
- **Turns and legality:** checks it is your turn and that the move is legal through the game's engine (`:178-206`). It parses the move with the engine's zod schema (`:182-185`) and maps `IllegalMoveError` to a 400 (`:189-191`).
- **Optimistic concurrency:** a stale `expectedSeq` returns 409 (`:162-164`).
- **Clocks:** server-side, with increments (`:194-202`). A 5-second background sweep ends games whose clock ran out (`:64-73`, `:246-265`).
- **Resign and draws:** resign (`:207-210`); draw offer, accept and decline (`:211-223`).
- **3+ player games:** a player who leaves is eliminated and the rest play on (`:283-307`).
- **Move log and results:** every action is stored in the ordered log `GameMove` (`:326-331`). The per-player result is written to the session and audited (`:334-364`).
- **Seating:** a secure shuffle (`:104-111`).
- **Practice:** one user holds every seat, with no clock (`:110-121`).

**Session lifecycle** (`backend/api/src/games/games.service.ts`) [Verified]:
- **Availability gate:** returns 409 unless a `GameAvailability` row says `available` (`:50-55`). The default is `coming-soon` (`:39`).
- **Create** (`:69-89`) and **matchmaking**, which uses `FOR UPDATE SKIP LOCKED` and excludes blocked users (`:91-112`).
- **Activation** when the table fills (`:114-129`).
- **Early start** for Ludo (`:135-149`).
- **Invite** (connections only; `:157-173`) and **join** (`:175-188`).
- **Read** (`:190-194`), **move log** (`:211-215`) and **result** (`:217-223`).
- **Computer opponents:** none are registered (`HAS_BOT = {}`, `:16-17`). `solo-challenge` for 2+ player games returns 400 (`:75-77`).

**Live channel** (`backend/api/src/games/games.gateway.ts`) [Verified]:
- **Endpoint:** `wss://<host>/api/v1/realtime/games?sessionId=` (`:15`, `:28-43`).
- **Admission:** session-cookie authentication, an origin allowlist check, and players only (`:84-101`).
- **Messages:** `state` on connect and on `sync`; `update` broadcast after each accepted action (`:186-195`); `connection` presence (`:128`, `:159`); `error` to the sender only (`:168-184`).
- **Limits:** 10 messages per second (`:17`, `:134-140`).
- **Abandonment:** a player who stays disconnected for 60 s loses (`:54`, `:153-166`).
- **Rooms are held in memory on one instance** (`:42`, `:49`).

**Data model** [Verified]:
- **Prisma models:** `GameAvailability`, `GameSession` (opaque JSON `state` and `result`), `GameMove` (unique `sessionId` + `seq`), `GameSessionPlayer`, `GameInvite` (`backend/api/prisma/schema.prisma:1271-1340`).
- **New migration:** `prisma/migrations/20261208120000_game_moves/migration.sql`. Its `GameMove` table only; the other tables come from `20261123131048_assistant_markets_games`.

### Capability matrix

Legend: ✅ implemented · ◐ partially implemented · ✗ missing · — not applicable

| Capability | Chess | Draughts | Ludo | Puzzle | Pool |
| --- | --- | --- | --- | --- | --- |
| Engine source | ✅ `chess.engine.ts` | ✅ `draughts.engine.ts` | ✅ `ludo.engine.ts` | ✅ `puzzle.engine.ts` | ✗ |
| Rules and mechanics | ✅ via chess.js, including promotion | ✅ compulsory and majority capture, flying kings (`draughts.engine.ts:11-14`) | ✅ (`ludo.engine.ts:12-21`) | ✅ push one crate, no pull (`puzzle.engine.ts:5-7`) | ✗ |
| State representation | ✅ LAN move list, FEN, SAN (`chess.engine.ts:6-12`) | ✅ move list, FEN, notation (`draughts.engine.ts:41-48`) | ✅ tokens, turn, dice, sixes, out (`ludo.engine.ts:32-46`) | ✅ level, steps, solved (`puzzle.engine.ts:28-35`) | ✗ |
| Player actions and validation | ✅ `{from,to,promotion?}` (`:14-18`) | ✅ `{from,to,takes?}` with an ambiguity error (`:51-58`, `:102-104`) | ✅ `roll` / `move token` (`:48-51`, `:117-174`) | ✅ `steps` / `undo` / `restart` (`:37-41`) | ✗ |
| Legal moves exposed to the client | ✗ the view has no move list (`chess.engine.ts:82-92`) | ✅ `legalMoves` (`draughts.engine.ts:137`) | ✅ `movableTokens` (`ludo.engine.ts:200`) | — the board is rendered | ✗ |
| Turn management | ✅ | ✅ | ✅ including extra rolls and three sixes | ✅ single seat | ✗ |
| Scoring | — | — | — | ◐ steps and pushes per solved level (`puzzle.engine.ts:139`); no score or ranking | ✗ |
| Win | ✅ checkmate | ✅ opponent has no move | ✅ all tokens home, or last player standing | ✅ all 6 levels solved | ✗ |
| Loss | ✅ resign, timeout, abandon | ✅ | ✅ including elimination with 3+ players | ◐ resign only (no clock) | ✗ |
| Draw | ✅ stalemate, insufficient material, threefold, fifty-move, agreement, timeout without mating material | ✅ insufficient material, threefold, 25-move, 16-move, agreement | — `drawsAllowed: false` | — | ✗ |
| Timers | ✅ server clocks; invite-friend games may set 60–3600 s plus 0–60 s increment (`games.controller.ts:17`) | ✅ | ✅ 300 s + 5 s | — no clock | ✗ |
| Difficulty levels | ✗ | ✗ | ✗ | ◐ six fixed levels in order; no selection | ✗ |
| Computer opponent | ✗ (`HAS_BOT` is empty) | ✗ | ✗ | — | ✗ |
| Multiplayer | ✅ matchmaking and invite-friend | ✅ | ✅ 2–4, early start | — single-player | ✗ |
| Practice (one user plays every seat) | ✅ | ✅ | ✅ (all 4 colours) | ✅ (same as solo) | ◐ a session can be created but never finishes |
| Session creation and persistence | ✅ Postgres JSON state and move log | ✅ | ✅ | ✅ | ◐ session row only |
| Game completion | ✅ | ✅ | ✅ | ✅ | ✗ |
| Reconnection and resumption | ◐ state persisted; `GET` session or WS `sync` restores it. There is **no "my sessions" endpoint** and abandonment is 60 s after a WS disconnect. | ◐ same | ◐ same | ◐ same; progress is per session (each new session starts at level 1) | ✗ |
| Rewards and achievements | ✗ (career achievements exist but are not linked to games) | ✗ | ✗ | ✗ | ✗ |
| Leaderboards | ✗ | ✗ | ✗ | ✗ | ✗ |

**Backend tests** [Verified to exist; **not run** in this assessment, because they need a database]:
- `backend/api/test/chess.e2e-spec.ts`: 8 tests, including the live channel and abandonment.
- `draughts.e2e-spec.ts`: 4.
- `ludo-puzzle.e2e-spec.ts`: 6.
- `realtime.e2e-spec.ts:252-300`: 3 lifecycle tests (availability, invites, matchmaking).

## 4. API endpoint inventory

[Verified] The routes are defined in `backend/api/src/games/games.controller.ts`:
- Registration: `SocialModule` (`backend/api/src/social/social.module.ts:13-16,60-62`), which is imported by `AppModule` (`backend/api/src/app.module.ts:10,35`).
- Game responses are **not** wrapped in the `{success, data}` envelope; errors still are (`games.controller.ts:25`).
- **Authentication:** all routes need the session cookie unless marked public.
- **CSRF:** every non-GET request has its `Origin` checked (`backend/api/src/bootstrap.ts:34`).
- **Rate limits:** global 120 requests a minute (`app.module.ts:21-22`); moves have their own limit of 120 a minute (`games.controller.ts:67`).

**Common errors, applying to every authenticated route below:**
- `401` when not signed in.
- `429` when rate-limited.
- `404` for a session the caller is not a player in (non-players cannot see a session exists).
- `409 NOT_ALLOWED_IN_STATE` for wrong-state actions.

The table lists only the errors specific to each route.

| # | Method | Route | Auth | Request | Response | Route-specific errors | Purpose | Uses the engine |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | GET | `/games` | Public; `Cache-Control: max-age=60` | — | `{games:[{id, availability, message?}]}` | — | Availability catalogue | No (DB availability rows) |
| 2 | POST | `/games/{gameId}/sessions` | User | `{mode, timeControl?}` (`controller:13-19`) | 201 `GameSession` | 400: single-player game in a multiplayer mode, or `solo-challenge` without a bot (`service:73-77`). 409: not available or in maintenance. | Create a session (invite-friend: waiting; practice or solo: active immediately) | Yes, `initState` for solo and practice |
| 3 | POST | `/games/{gameId}/matchmaking` | User | — | 200 `GameSession` (waiting or active) | 400: single-player game. 409: not available. | Join or open a lobby; starts automatically when full | Yes, on activation |
| 4 | POST | `/games/sessions/{id}/invitations` | User, a player | `{connectionId}` | 201 `{inviteId}` | 403: not a connection, or blocked. 409: not an invite-friend session or not waiting, or `CONFLICT` already invited. | Invite a connection (sends a notification) | No |
| 5 | POST | `/games/sessions/{id}/join` | User | — | 200 `GameSession` | 404: not invited (unless matchmaking). 409: full or started. | Join; activates when full | Yes, on activation |
| 6 | GET | `/games/sessions/{id}` | User, a player | — | `GameSession`, with `state` = engine view plus referee fields (`play.service.ts:128-155`) | — | Read the current state | Yes |
| 7 | GET | `/games/sessions/{id}/result` | User, a player | — | `{sessionId, gameId, outcome, finishedAt}` | 409: not finished | The caller's outcome | Indirectly |
| 8 | POST | `/games/sessions/{id}/moves` **(new)** | User, a player | `{move, expectedSeq?}` | 200 `GameSession` | 400: invalid or illegal move. 409: not your turn, out of the game, not active, or time ran out; `CONFLICT` for a stale `expectedSeq`. | Make a move (all games) | **Yes** |
| 9 | GET | `/games/sessions/{id}/moves` **(new)** | User, a player | — | `{sessionId, moves:[{seq, kind, playerId, data, at}]}` | — | Ordered action log | Log of engine records |
| 10 | POST | `/games/sessions/{id}/start` **(new)** | User, a player | — | 200 `GameSession` | 403: not the host (invite-friend). 409: already started, auto-start game, or too few players (`service:135-149`). | Start Ludo early (2–3 players) | Yes |
| 11 | POST | `/games/sessions/{id}/resign` **(new)** | User, a player | — | 200 `GameSession` | 409: not active | Resign (2-player games end; Ludo with 3+ continues) | Yes |
| 12 | POST | `/games/sessions/{id}/draw` **(new)** | User, a player | `{action: offer \| accept \| decline}` | 200 `GameSession` | 409: draws not allowed (Ludo, puzzle, practice), already offered, or nothing to answer | Draw negotiation (chess and draughts) | Yes |
| 13 | PUT | `/platform/games/{gameId}` | Platform admin | `{availability, message?}` | `{success, data:{id, availability, message?}}` (enveloped) | 403: not an admin | Switch a game on, off or to maintenance | No |
| WS | GET (upgrade) | `/api/v1/realtime/games?sessionId=` | Session cookie, allowed origin, a player | `move` / `resign` / `offer-draw` / `accept-draw` / `decline-draw` / `sync` | `state` / `update` / `connection` / `error` | HTTP 401 / 403 / 404 on upgrade | Live play | Yes |

**Internal-only engine functions** (not reachable through any endpoint) [Verified]:
- `PlayService.abandon` (triggered only by a WS disconnect);
- `sweep` (5-second interval);
- `eliminate`;
- `timeoutResult`;
- `initState`;
- every engine's `apply`, `result` and `view`.

**OpenAPI and frontend contract status** [Verified]:
- `backend/api/openapi/openapi.json` has **210 operations** (205 at `22251d6`). The 5 added are #8–#12 above.
- The WebSocket is documented in prose only (`backend/api/src/openapi/document.ts:58-62`).
- `GameSession.state` is an untyped `object` described in prose (OpenAPI `components.schemas.GameSession.properties.state.description`). It matches the engine views field for field, including the absence of chess legal moves.
- `frontend/domain` contract: **out of date.** `pnpm --filter @grooveli/frontend-domain api:check` exits 1. It reports that `src/api/generated/openapi.ts`, `operations.ts` and `bare-responses.ts` are out of date.
  - **Consequence 1:** the same-origin proxy answers 404 "Unknown API operation" for every operation not in the generated list (`frontend/domain/src/api/proxy.ts:26,190,205-206`). So all 5 new operations are currently **blocked by the frontend proxy**.
  - **Consequence 2:** `bare-responses.ts:7-13` lists only the 7 original game operations. The client would reject the new operations' bare bodies as contract violations (`frontend/domain/src/api/client.ts:307-312`).
- Documentation nit: `backend/api/openapi/ENDPOINTS.md:306` marks `PUT /platform/games/{gameId}` as **[added]**, but it already existed at `22251d6`.

## 5. Existing frontend implementation

| Area | What exists [Verified] | Reusable? |
| --- | --- | --- |
| City catalogue and copy | `frontend/city/src/services/games.ts:16-90`: ids, titles, taglines, player counts, planned modes, accents, mode labels | Yes. Rename "Checkers" copy if the product wants "Draughts (10×10)". |
| City zod schemas | `services/games.ts:93-118`: listing, `GameSession` (with `state: z.unknown()`), `GameResult` | Partly. Per-game `state` schemas are needed. |
| City `HttpGamesService` / `UnavailableGamesService` | `services/games.ts:125-218` | **Unused.** No caller of `createGamesService` exists. It bypasses the shared domain client (no contract checks, `credentials: 'same-origin'`, swallows errors). Replace it; don't extend it. |
| Play gate | `GAME_CLIENTS = {}` and `isPlayable()` at `services/games.ts:225-229`: "Play" appears only when the game is available **and** a client is registered | Yes. This is the intended switch. |
| City panels | `frontend/city/src/ui/GamesPanels.tsx`: game detail panel with a disabled "Play" (`:169-174`), hub grid (`:183-215`), SVG game art (`:30-132`) | Yes. Replace the disabled button with a launch action. |
| City wiring | `frontend/city/src/app/App.tsx:113` (mock listings), `:121-131` (domain query in API mode), `:341-343` (station opens a panel), `:612-616` (overlays) | Yes |
| 3D Games Zone | `frontend/city/src/world/gamesZone.ts` (6 stations: hub plus 5 games, `:100`), `scene/games/*` (pavilion, furniture, simulated crowd) | Yes. Entry points only. |
| Domain catalogue | `frontend/domain/src/api/services.ts:44-46,98-101` (API), `:211-216` (mock: all coming soon); `adapters.ts:182-195`; `queries.ts:50-52` | Yes. Extend with session operations. |
| Web | `frontend/web/src/lib/api/hooks.ts:41-42` `useGamesCatalogue()`. **No games route or page in the web app.** | Hook only |
| City → web intents | `frontend/domain/src/types.ts:752-776` (`CityIntent`), `navigation.ts:117` (`buildWebUrl`) | Yes. Add game intents. |
| Realtime | **No WebSocket client anywhere in the frontend.** City presence is simulated (`frontend/city/src/services/presence.ts:6-13`). | — |
| State management | Zustand is used only for the web mock-mode persisted store (`frontend/web/src/lib/store/store.ts`). TanStack Query handles server state. | Use TanStack Query for game state |
| Tests | `frontend/city/tests/games.test.tsx`: 13 tests on layout, catalogue, honest "Coming soon" and the hub. Also `api-mode.test.tsx` and `integration.test.tsx`. | Update when Play is enabled |
| Docs | `docs/GAMES_CONTRACT.md` | **Stale.** It says "Nothing here exists on the backend" and refers to `VITE_GAMES_API_URL` (`:12`), which no code uses. |

Placeholders and unavailable states that can become functional:
- `GamePanel`'s disabled "Play — coming soon" button (`GamesPanels.tsx:170-174`);
- the "isn't playable yet" copy (`:163-166`);
- the hub text "game sessions are not available in this frontend" (`:188-190`);
- the mock `listGames` comment (`domain/src/api/services.ts:214`).

All must stay honest for `pool` and for mock mode.

## 6. Frontend gap analysis by game

Only requirements supported by the engine and contract are listed. ✓ needed · ✗ not needed · ◐ partial or conditional

| Need | Chess | Draughts | Ludo | Puzzle |
| --- | --- | --- | --- | --- |
| Playable interface and board | ✓ 8×8; parse FEN locally (a small parser, no library) | ✓ 10×10, squares 1–50; parse draughts FEN including kings | ✓ cross board: 52-square loop, 4 yards, 5-square home columns. Board geometry is frontend-only, mapped from `squares` / `tokens`. | ✓ tile grid from `board` rows |
| Interaction controls | ✓ select a piece, then a target; **promotion picker** when a pawn reaches the last rank | ✓ select from the server's `legalMoves`; pick `takes` when two routes share from/to | ✓ "Roll" button, then choose among `movableTokens` | ✓ arrow keys plus on-screen direction pad; undo; restart |
| Legal-move hints | ◐ none from the server; v1 relies on server rejection | ✓ from `legalMoves` | ✓ `movableTokens` | — |
| Session creation | ✓ practice / matchmaking / invite-friend (optional time control) | ✓ same | ✓ same, plus early "Start" (2–3 players) | ✓ solo (practice and solo-challenge behave the same) |
| State sync | ✓ | ✓ | ✓ | ◐ single-player; refresh after each own action only |
| Move submission with `expectedSeq` | ✓ | ✓ | ✓ | ✓ |
| Turn indicator | ✓ `toMove` / `yourSeats` | ✓ | ✓ including "roll again" and three-sixes messaging from `last` | — |
| Opponent presentation | ✓ `players[].displayName` with seat colour | ✓ | ✓ up to 3 opponents, plus `outColours` | — |
| Timers | ✓ `clocksMs` counted down locally, refreshed from the server | ✓ | ✓ with +5 s increment shown | ✗ |
| Draw offer / accept / decline | ✓ | ✓ | ✗ | ✗ |
| Resign | ✓ | ✓ | ✓ (with 3+ players you are out and others continue) | ✓ (ends the run) |
| Multiplayer lobby and matchmaking | ✓ waiting state, poll until active | ✓ | ✓ waiting room with player list and "Start now" | ✗ |
| Invitations | ◐ blocked by backend invite discovery (B2) | ◐ same | ◐ same | ✗ |
| Reconnection handling | ✓ resume from the URL, refetch, handle 409 stale-seq | ✓ | ✓ | ✓ |
| Result presentation | ✓ `state.result.reason` plus `/result` outcome | ✓ | ✓ including last-player-standing | ✓ levels solved, steps and pushes |
| Score and rewards | ✗ (none in the backend) | ✗ | ✗ | ◐ per-level steps and pushes only |
| Responsive mobile controls | ✓ tap-to-move | ✓ tap-to-move | ✓ large tap targets | ✓ direction pad |
| Loading, error, unavailable, maintenance, signed-out | ✓ | ✓ | ✓ | ✓ |
| Computer opponent UI | ✗ (none in the backend) | ✗ | ✗ | — |

**Pool:** no playable UI. Keep it "Coming soon" through the `GAME_CLIENTS` gate, even if availability is switched on by mistake.

## 7. Recommended rendering technology by game

[Recommendation] Use no new frontend dependency and no Three.js for boards.

| Game | Technology | Why |
| --- | --- | --- |
| Chess | React + SVG board, with each square a `<button>` in a DOM grid for keyboard and screen readers. Pieces as SVG or Unicode glyphs (the existing `GameArt` already uses ♞ ♚). | 64 static cells. FEN parsing and last-rank promotion detection are trivial. **Do not add `chess.js` to the frontend**: the server validates moves. Ask the backend to add `legalMoves` instead (B5). |
| Draughts | React + SVG, with the same accessible cell pattern | 50 playable squares. The server supplies `legalMoves`, so no rules code is needed on the client. |
| Ludo | React + SVG (15×15 grid layout) plus a CSS dice animation (respecting reduced motion) | Static board with token positions from the server. The dice result is server-rolled; the animation is purely presentational. |
| Puzzle | React + CSS grid (or SVG) | Small grids (≤ 9×7) with a text board from the server |
| Pool | None now | No engine. Canvas 2D would be the candidate later. |

Not recommended:
- **React Three Fiber:** a WebGL context for a board adds load, breaks the non-WebGL fallback and gives no gameplay benefit. The 3D Games Zone stays the place you walk to, not the board.
- **Canvas 2D:** unnecessary for grid games and worse for accessibility.

## 8. Proposed frontend architecture

[Recommendation, apart from the verified facts it cites]

1. **Where boards live: web app routes.** Proposed routes:
   - `/games`: accessible catalogue, also linked from the non-3D directory;
   - `/games/[gameId]`: how to play and choosing a mode;
   - `/games/sessions/[sessionId]`: lobby, then play, then result.

   This follows the project rule that the city "dispatches intents to web workflows". It works without WebGL and on any device, and it gives one implementation of each board.

   The city adds `CityIntent`s `{type:'openGame', gameId}` and `{type:'openGameSession', sessionId}` (`domain/src/types.ts:752`, `navigation.ts:117`). The station's "Play" button navigates to the web route with a "Back to the city" return link.

   *Owner decision D1.* The alternative is DOM overlays inside the city for immersion, at the cost of duplicating them for the non-3D path.
2. **Contract:** regenerate the domain contract (`api:generate`). This is frontend-owned generated code. It unblocks the proxy allow-list and bare-response handling for operations #8–#12.
3. **Domain layer** (`frontend/domain/src/api`):
   - a `games` service with `getSession`, `listMoves`, `getResult` and mutations: `createSession`, `matchmake`, `join`, `start`, `move`, `resign`, `draw`, `invite`;
   - adapters with **per-game zod state schemas** (chess, draughts, Ludo, puzzle) mirroring the documented fields, so unknown shapes become contract violations rather than crashes;
   - query keys scoped to the user.
   - **Mock mode:** games report "Requires the live games service". **No simulated play** (project rule: no fake multiplayer).
4. **State and synchronisation:**
   - Game state is server state in TanStack Query. Every mutation returns the full `GameSession`, so the cache is updated with `setQueryData`.
   - **v1 transport is polling:** `refetchInterval` of about 2 s while active or waiting, paused in background tabs, stopped when finished.
   - Always send `expectedSeq`. On a 409 `CONFLICT`, refetch and tell the player the position changed.
   - Clocks count down locally from `clocksMs` at response time and re-sync on every fetch.
   - The WebSocket comes later (see B1).
   - Zustand is not needed. Local UI selection state stays in components.
5. **A board component per game** under a `games` feature folder in the web app, sharing:
   - a session shell: header with players and clocks, turn banner, action bar (resign, draw), result dialog and move list from `GET …/moves`;
   - common loading, error, maintenance and signed-out states;
   - the existing design system and app-shell navigation.
6. **Gating:**
   - a "Play" action appears only for `available` games with a registered client (keep `GAME_CLIENTS` and `isPlayable`, moved to or shared with the domain);
   - play requires sign-in;
   - `pool` is never registered.
7. **Tests:**
   - unit tests per board using fixtures shaped like the documented views;
   - adapter contract tests;
   - simulated API browser journeys (`page.route` fixtures, the same pattern as `frontend/e2e/tests/api-*.spec.ts`) for practice, matchmaking then active, illegal move, stale sequence, resign and result.

## 9. Backend blockers and missing contracts

Each item is labelled **Verified** or **Assumption / risk**, and with who owns the fix.

| # | Issue | Evidence | Impact on frontend | Owner |
| --- | --- | --- | --- | --- |
| B1 | **The live WebSocket can't be reached from the deployed frontend.** The `/api/v1` same-origin proxy is a Next.js serverless route handler that only handles GET, POST, PUT, PATCH and DELETE, so it cannot pass a WebSocket upgrade. The session cookie belongs to the frontend origin, so a direct `wss://` to the backend origin would arrive without it. | Verified: `frontend/web/src/app/api/v1/[...path]/route.ts:1-33`; `games.gateway.ts:92-93`. | Live push is unavailable; use REST polling for v1. The REST API covers every action. | Backend and infrastructure. Options: a short-lived WS ticket endpoint plus a CORS-allowed direct `wss`, a shared parent domain, or a WS-capable edge. |
| B2 | **Invitees cannot discover the session.** The invite notification links to `/city` with no session id, and no endpoint lists your invitations or sessions. | Verified: `games.service.ts:171`; the 13 operations above. | The invite-friend flow can't be completed in the UI, and resuming on another device is impossible. | Backend: include a session link in the notification and/or add `GET /me/game-sessions` (or invitations). |
| B3 | **No cancel or leave for waiting sessions.** `cancelled` is in the schema but never set. | Verified: `schema.prisma` GameSession status comment; no code sets it. | Abandoned matchmaking lobbies stay open. A later joiner can be matched with someone who has gone, and waits out a 10-minute clock. | Backend |
| B4 | **Activation emits no live event.** `activate()` doesn't call `emit`. | Verified: `games.service.ts:121-129` vs `play.service.ts:85-93,226`. | Even with WebSockets, a waiting player isn't told the game started; poll or `sync` in the lobby. | Backend (minor) |
| B5 | **Chess view has no legal moves.** | Verified: `chess.engine.ts:82-92`. | No move hints; the player learns from server rejections. | Backend enhancement (`chess.moves({verbose:true})`) |
| B6 | **No game is enabled by default.** No seed or migration inserts `GameAvailability` rows. | Verified: `games.service.ts:39`; `frontend/seed-preparation/DATA_MAPPING.md:50,695`; `realtime.e2e-spec.ts:258-269`. | Hosted catalogue shows "Coming soon" until a platform admin calls `PUT /platform/games/{id}`. Pool must stay off. | Backend and operations |
| B7 | **Rate limiting may be shared across users behind the proxy.** The throttler uses its default per-IP tracking (120 a minute). The proxy doesn't forward the client IP. | Assumption / risk: the default tracker and the header allow-list are verified (`app.module.ts:21-22,40`; `proxy.ts:47`), but the hosted IP behaviour is unverified. | Polling by several users could exhaust a shared bucket. | Backend and infrastructure; confirm before release |
| B8 | **Abandonment is only detected on WebSocket disconnect.** Untimed sessions (practice, puzzle) never expire. | Verified: `games.gateway.ts:153-166`; `play.service.ts:116,248`. | Polling players are never "abandoned"; timed games end by clock instead. Stale untimed sessions accumulate. | Backend (minor) |
| B9 | **Missing scope:** no computer opponents, difficulty levels, rewards, achievements or leaderboards for games, and no pool engine. | Verified: `games.service.ts:16-17`; `README.md:188,210`. | Those UIs must not be built or implied. | Product and backend |
| B10 | **`GameSession.state` is untyped in OpenAPI.** | Verified: spec component schema. | The frontend must hand-write per-game schemas from prose, so contract drift won't be caught by `api:check`. | Backend (optional: publish per-game schemas) |
| B11 | **Live rooms are held in memory on one instance.** | Verified: `games.gateway.ts:42,49`. | Affects only future WebSocket use if the backend scales out. | Backend |
| B12 | **Deployment status is unknown.** No deploy manifest is in the repository (no `render.yaml` or Dockerfile). | Verified: absence. `start:prod` runs `prisma migrate deploy` (`backend/api/package.json:10`). | Whether the hosted API runs `dc378b2` or later, and has applied `20261208120000_game_moves`, was **not verified**. | Backend; confirm before frontend acceptance |

## 10. Deployment readiness (repository evidence only)

| Question | Answer |
| --- | --- |
| Engines registered in the backend app? | **Yes** [Verified]: `engines/index.ts:8-13` → `PlayService`. `GamesService`, `PlayService`, `GamesGateway` and both controllers are in `SocialModule` (`social.module.ts:60-62`), which `AppModule` imports (`app.module.ts:35`). |
| API endpoints exposed? | **In source, yes**: 13 REST operations and 1 WebSocket. **Through the frontend proxy, no** for #8–#12, until the contract is regenerated. **Hosted: not verified.** |
| Database migrations required? | **Yes**: `20261208120000_game_moves` (`GameMove` table). It applies automatically if the host runs `start:prod`, which is assumed. |
| Additional environment variables? | **None for games** [Verified]. `RESEND_API_KEY` (optional) was added in `52eafcc` for mail, unrelated to games. Existing `TRUST_PROXY` and CORS origins matter for B1 and B7. |
| New backend dependencies? | `chess.js` 1.4.0 (`backend/api/package.json`), plus vendored `draughts.js` with its licence. |
| Backend tests exist? | **Yes**, 21 game tests across 4 files. **Not run here.** |
| Deployment config supports it? | **Unknown.** No deployment manifest is in the repository. The HTTP features need nothing new. The live channel needs WebSocket support at the host *and* a reachable path from the frontend (B1). |
| Are the games live in production? | **Not established.** Source on `origin/main` does not prove deployment. Even if deployed, every game reports `coming-soon` until enabled (B6). |

## 11. Prioritised frontend implementation tasks

**P0: foundation**
- **F1.** Regenerate the domain API contract and update the contract tests. `api:check` should pass again.
- **F2.** Domain `games` service, per-game state adapters with zod, query keys and mutations. Mock mode: "Requires the live games service".
- **F3.** Web session shell and routes:
  - catalogue, game page, session page with lobby, play and result;
  - sign-in gating and navigation entry;
  - polling sync hook with `expectedSeq` and conflict handling;
  - clocks, resign and draw bar, result dialog, move list.

**P1: games, in order of risk**
- **F4. Puzzle** (Grooveli Movers): single-player, untimed, no polling. It proves the pipeline end to end. Keyboard input and a direction pad; undo and restart.
- **F5. Draughts:** server-provided legal moves; `takes` disambiguation; practice and matchmaking.
- **F6. Chess:** tap-to-move, promotion picker, draw offers; practice and matchmaking; custom time control on invite-friend once B2 is resolved.
- **F7. Ludo:** board geometry, server dice, movable tokens, early start, eliminated players, 2–4 player lobby.

**P2: entry points and polish**
- **F8. City integration:**
  - new `CityIntent`s;
  - register the built clients in the Play gate;
  - make "Play" in `GamePanel` launch the web route with a return link;
  - update the hub copy honestly per game;
  - update `games.test.tsx`.
- **F9. Web non-3D directory and landing links** to `/games`.
- **F10. Tests:** unit tests per board, contract tests, and simulated API browser journeys per game (desktop and mobile).
- **F11. Docs:** replace the stale `docs/GAMES_CONTRACT.md`. Record mock limitations and backend dependencies B1–B12.

**Deferred (blocked by the backend)**
- Invite-friend UI (B2).
- Live WebSocket client (B1, B4).
- Chess move hints (B5).
- Computer opponents, difficulty, leaderboards and rewards (B9).
- Pool.

## 12. Recommended implementation sequence

1. **Owner decisions before coding** [Recommendation]:
   - D1: web routes vs city overlays (web recommended).
   - D2: accept polling for v1.
   - D3: who enables availability for staging and testing.
   - D4: confirm rate-limit behaviour (B7).
   - D5: mock-mode presentation ("requires live service").
2. **F1 → F2:** contract and domain layer, with tests.
3. **F3 + F4:** shell plus puzzle. Run the first simulated API browser journey.
4. **F5 → F6:** two-player boards on the same shell (practice first, then matchmaking).
5. **F7:** Ludo (most board geometry and lobby logic).
6. **F8 → F9:** city and directory entry points, enabled per game as each client lands.
7. **F10 → F11:** full regression, documentation, owner acceptance.
8. **Later, when the backend delivers:**
   - invite-friend (B2);
   - WebSocket transport replacing polling (B1, B4);
   - chess hints (B5).

**What can be delivered immediately, once the contract is regenerated and a staging backend has the games enabled** [Assumption: such an environment exists]:
- puzzle, draughts and chess practice and matchmaking;
- Ludo matchmaking with early start.

All of this works over REST polling.

**What depends on backend work:**
- invitations;
- live push;
- chess move hints;
- bots, leaderboards and rewards;
- pool.

## 13. Readiness matrix

| Game | Engine | API | Sessions | Frontend UI | Integration | Blockers |
| --- | --- | --- | --- | --- | --- | --- |
| Chess | ✅ chess.js; all draw rules and FIDE timeout | ✅ 13 REST + WS in source; **5 new operations blocked by the stale frontend contract** | ✅ practice, matchmaking, invite (◐ no discovery); clocks | ✗ info panel only; Play disabled | ✗ | Contract regen (F1); B1 live push; B2 invites; B5 no legal moves; B6 enable; B7 rate-limit risk |
| Draughts (`checkers`) | ✅ vendored draughts.js, 10×10 | ✅ same | ✅ same | ✗ | ✗ | F1; B1; B2; B6; B7 |
| Ludo | ✅ own engine, 2–4, server dice | ✅ same, plus `start` | ✅ including early start and elimination | ✗ | ✗ | F1; B1; B2; B3 stale lobbies; B6; B7 |
| Puzzle (Grooveli Movers) | ✅ 6 levels, server-verified steps | ✅ same | ✅ solo, untimed | ✗ | ✗ | F1; B6. B8 (untimed sessions never expire) is minor. |
| Pool | ✗ none | ◐ routes accept `pool`; sessions never finish | ◐ create only | ✗ (keep "Coming soon") | — | B9 no engine; must remain disabled (B6) |

---

**What this assessment did:**
- read source on `origin/main` (= HEAD);
- ran one read-only contract check, with the side effect disclosed in section 1;
- wrote this report.

**What it did not do:**
- implement anything;
- change backend or shared code;
- add dependencies;
- touch any database;
- contact the hosted API;
- merge, rebase, commit or push.
