# Assignment G02 — Games API, Secure Proxy and Shared Gameplay Foundation

**Status:** the shared foundation is implemented and verified locally. No game boards were built. Nothing was committed or pushed, and no hosted API was contacted. The next step is the owner's review, before G03 (Grooveli Movers).

Backend facts below are quoted from the checkout at `6eafbcd`, as `file:line`. Backend paths are relative to `backend/api/src/` unless they say otherwise.

---

## 1. Baseline

| Item | Value |
|---|---|
| Branch | `Frontend-elsuraj` |
| HEAD at the start of G02 | `58751c1` docs(games): Swagger Games section lists the playable games |
| `origin/main` after `git fetch` | `6eafbcd` feat(games): integration support for the frontend proxy |
| Action taken | `git merge --ff-only origin/main`, **approved by the owner** ("Fast-forward, then build"). There were no other merges, rebases, commits or pushes. |
| HEAD now | `6eafbcd` (= `origin/main`) |
| Backend changes since `58751c1` | 18 files, +1211/−24. Adds the per-user throttler and trusted proxy IP, session discovery, invitations list and decline, leave, chess `legalMoves`, realtime tickets, and `test/games-integration.e2e-spec.ts`. |
| Backend changes since `dc378b2` | Includes the commit above, plus `58751c1` (Swagger lists the playable games). |
| Working tree at the start | The regenerated contract files, plus the untracked `docs/GAMES_INTEGRATION_ASSESSMENT.md`. |

## 2. Capability matrix

The categories are: **verified in checkout** (code read at `6eafbcd`), **remote only**, **documented but not in source**, and **deployment unverified** (in code, but `ANSWERS.pdf` marks it "(new)": live only after the next backend push).

| Capability | In source | Evidence | Deployed? |
|---|---|---|---|
| Per-user rate limiting | Verified in checkout | `common/throttle.guard.ts:33-35` (tracker `user:<id>`, else `ip:<clientIp>`); `app.module.ts:22-23,41-43` | Deployment unverified ("(new)") |
| Trusted proxy IP | Verified in checkout | `common/throttle.guard.ts:17-21` (timing-safe secret compare, then `isIP`); `config/env.ts:43` (`PROXY_SHARED_SECRET` min 32) | Deployment unverified ("(new)") |
| Invitation discovery | Verified in checkout | `games/games.controller.ts:74`; `games/games.service.ts:196` | Deployment unverified ("(new)") |
| Invitation decline | Verified in checkout | `games/games.controller.ts:81`; `games/games.service.ts:217` | Deployment unverified ("(new)") |
| Session discovery | Verified in checkout | `games/games.controller.ts:64` (`?status=` comma list); `games/games.service.ts:224` | Deployment unverified ("(new)") |
| Leave and cancel (waiting only) | Verified in checkout | `games/games.controller.ts:88`; `games/games.service.ts:238-255` | Deployment unverified ("(new)") |
| Chess legal moves | Verified in checkout | `games/engines/chess.engine.ts:91` | Deployment unverified ("(new)"). The frontend treats them as optional. |
| Realtime tickets | Verified in checkout | `auth/realtime.controller.ts:9,17-20`; `auth/session.service.ts:9,97-115` | Not marked "(new)" in `ANSWERS.pdf`, but the code exists only in `6eafbcd`, so treat it as unverified. |
| `expectedSeq` conflict | Verified in checkout | `games/play.service.ts:162` (409 CONFLICT) | Deployed with the four games (per `ANSWERS.pdf`); not independently verified. |

Nothing is remote-only or documented-only after the fast-forward.

## 3. Assessment vs clarification differences

| Assessment item (`GAMES_INTEGRATION_ASSESSMENT.md`) | Now |
|---|---|
| B1: a WebSocket can't be reached behind the proxy | **Resolved in source** by realtime tickets plus a direct `wss` connection (the Origin must be in `CORS_ORIGINS`, `games.gateway.ts:91`). Implemented in section 9. |
| B2: invitees can't discover sessions | **Resolved**: `GET /games/invitations`, `GET /games/sessions`, and an invite notification href `/city?gameSession=…&invite=…` (`games.service.ts:175`). |
| B3: no leave or cancel | **Resolved** for waiting sessions. Active games still require resigning. |
| B4: activation emits no live event | **Still true** (`activate()` has no `emit`). The frontend polls lobbies, so a player waiting in a lobby still sees the game start. |
| B5: chess has no legal moves | **Resolved** (`chess.engine.ts:91`), pending deployment. |
| B6: no game enabled by default | Unchanged. A platform admin enables games (`ANSWERS.pdf`). The frontend performs no admin action. |
| B7: shared per-IP rate limit | **Resolved in source**: per user when signed in, and per IP via the trusted header when signed out. Section 5 has a new finding: the limit is per endpoint. |
| B8: abandonment only on WebSocket disconnect | Unchanged, and now relevant because tickets make WebSockets usable. See section 10. |
| B9–B12 | Unchanged. No bots, rewards or pool engine; `state` is untyped in OpenAPI; rooms are in memory; deployment is unverified. |

The new details from `ANSWERS.pdf` are:
- The backend is `https://grooveli-city.onrender.com`, and there is no test backend.
- Games are enabled by a platform admin.
- The error codes are 400 VALIDATION_FAILED, 401, 404, 409 NOT_ALLOWED_IN_STATE, 409 CONFLICT and 429 with `Retry-After`.

## 4. Contract changes

- `pnpm --filter @grooveli/frontend-domain api:generate` regenerated `domain/src/api/generated/{openapi,operations,bare-responses}.ts`.
- There are now **215 operations: 199 enveloped and 16 bare**. `api:check` reports: "✓ Up to date: 215 operations".
- All 16 bare operations are under `/games`, including the 5 new ones:
  - `listGameInvitations`
  - `declineGameInvitation`
  - `listMyGameSessions`
  - `leaveGameSession`
  - `createRealtimeTicket`, which is **enveloped** and sits at `POST /realtime/tickets`, not under `/games`.
- The API client already handled both response styles (`BARE_RESPONSE_OPERATIONS`). Tests cover:
  - a bare session read;
  - an enveloped ticket;
  - an enveloped game error;
  - an *enveloped* session where a bare one is documented, which is rejected as `unexpected-response`.
- The proxy's operation allow-list recognises the new paths. `/api/v1/realtime/games` is **not** an HTTP operation, so the proxy returns 404 for it and never tunnels it (`domain/tests/games.test.ts`, "the same-origin proxy recognises…").
- `domain/tests/api.test.ts`: the operation count changed from 205 to 215.
- The OpenAPI prose for `GameSession.state` does not mention chess `legalMoves`. The source does. The schema treats the field as optional.

## 5. Proxy security and deployment configuration

**How it works** (`domain/src/api/proxy.ts:96-153,288-296`; route `web/src/app/api/v1/[...path]/route.ts`):

- **Configuration.** `parseProxyForwarding({ secret: PROXY_SHARED_SECRET, clientIpHeader: API_PROXY_CLIENT_IP_HEADER })` enables forwarding only when the secret is at least 32 characters (the backend minimum, `config/env.ts:43`) **and** the IP header is one the platform sets: `x-real-ip` or `x-vercel-forwarded-for` (`proxy.ts:110`). Anything else returns `{enabled:false, reason}`, which never contains the secret.
- **Spoof stripping.** Every request has `x-grooveli-client-ip` and `x-grooveli-proxy-secret` deleted, whether forwarding is on or off. The existing request-header allow-list already blocked them; the deletion is a second guard.
- **IP source.** The IP is read only from the configured platform header. `parseVisitorIp` accepts exactly one IPv4 or IPv6 address and rejects lists, ports, zone IDs, brackets and over-long values.
  - The validator needs no dependency. It was cross-checked against Node's `isIP` on 39 cases: it never accepts anything the backend rejects, and it is stricter on zone IDs.
- **Injection.** Only when forwarding is enabled **and** a valid IP is present are both headers set server-side. Otherwise nothing is added, and the backend limits by the proxy's own address.
- **Secret scope.**
  - It is sent only to the configured `API_PROXY_TARGET`.
  - Upstream redirects are not followed: `redirect: 'manual'` already turns any 3xx into a 502.
  - It is never in a response, because of the response-header allow-list.
  - It is never logged; `proxy.ts` has no logging.
  - The route reads it from `process.env` at runtime on the Node.js runtime (`runtime = 'nodejs'`). It is not a `NEXT_PUBLIC_*` variable, so Next.js never inlines it into the bundle.
- **Unchanged.** Authentication, the CSRF origin check, the operation allow-list and the 503 when no target is configured all still apply. Tests confirm each one still refuses before anything reaches upstream.

**Why Vercel's headers.** Vercel documents that `x-real-ip` and `x-vercel-forwarded-for` carry the client's public IP as Vercel sees it. Explicit spoof protection is documented only for the "behind another proxy" case, which we don't use. Any other host must not set `API_PROXY_CLIENT_IP_HEADER` unless it guarantees that it overwrites that header.

**Rate-limit finding (new).** `@nestjs/throttler` 6.8 keys each counter as sha256(`Class-handler-throttler-tracker`). Limits are therefore **per user per endpoint**, 120 per 60 s, in one in-memory store.
- One tab polling a session uses 24 per minute on `GET /games/sessions/{id}`.
- Five tabs of the same account on the same game reach the limit.
- Moves have their own 120 per minute (`games.controller.ts:99`), and tickets 60 per minute (`realtime.controller.ts:17`).
- Polling backs off on 429 and honours `Retry-After`. Hidden tabs pause.

**Deployment configuration** (placeholders only; no real secret was generated or configured). Also recorded in `web/.env.example` and `docs/integration/DEPLOYMENT.md`.

| Where | Variable | Value |
|---|---|---|
| Render (backend) | `PROXY_SHARED_SECRET` | A random value of at least 32 characters, set by the backend owner |
| Vercel (web) | `PROXY_SHARED_SECRET` | The **same** value, in encrypted settings, not `NEXT_PUBLIC_` |
| Vercel (web) | `API_PROXY_CLIENT_IP_HEADER` | `x-real-ip` |
| Render | `CORS_ORIGINS` | Must include the frontend origin (needed for the WebSocket Origin check) |
| Vercel | `NEXT_PUBLIC_GAMES_REALTIME_ORIGIN` | `wss://<backend host>`, only after the section 10 decision |

**Safe behaviour when the secret or IP is missing:**
- The proxy forwards exactly as before.
- Signed-in users are still limited per user, because the backend reads the session cookie.
- Signed-out traffic shares the proxy's IP bucket.

That last point mainly affects sign-up and login limits, for example 5 sign-ups per hour per IP. It is a deployment decision, not a code change.

## 6. Domain models

`domain/src/api/games.ts` is exported from `@grooveli/frontend-domain/api`.

**Common model.** `GameSession` is a discriminated union on `gameId` (`ChessSession | DraughtsSession | LudoSession | PuzzleSession | PoolSession`). Every session has:
- `sessionId`, `status` and `players`;
- `kind` (`multiplayer | practice | single-player`);
- `play: PlayState | null`;
- `board` (the per-game view);
- `pendingTimeControl` (a waiting invite-friend lobby);
- `receivedAt` (for a local clock countdown only).

**`PlayState`** holds the referee fields (`games/play.service.ts:141-155`): `seats`, `toMove`, `yourSeats`, `out` (eliminated or abandoned seats), `clocksMs`, `incrementMs`, `drawOfferBy`, `seq` and `result` (playerId → win, loss, draw or abandoned, plus a reason). It also has two derived fields, `controlsEverySeat` and `myTurn`.

**Per-game views:**

| Game | Fields |
|---|---|
| Chess | `fen`, `turn`, `check`, `san`, `lastMove`, optional `legalMoves {from,to,promotion?}` |
| Draughts | `fen`, `turn`, `notation`, `legalMoves {from,to,takes}`, `lastMove` |
| Ludo | `colours`, `turn`, `dice`, `tokens`, `squares`, `movableTokens`, `sixesInARow`, `outColours`, `last`, and `board` (loop, home column, start and safe squares) |
| Puzzle | `level`, `levelCount`, `levelName`, `board` rows, `mover`, `steps`, `pushes`, `solved` |

**Validation.** Every view is validated with zod (`games.ts:99-170`). A malformed payload raises a `contractViolation`, so no board is ever rendered from a guess.

**Move input shapes** mirror the backend `moveSchema`s:
- `ChessMoveInput {from,to,promotion?}`
- `DraughtsMoveInput {from,to,takes?}` (squares 1–50)
- `LudoMoveInput` (`roll` or `move token`)
- `PuzzleMoveInput` (`steps`, `undo count?` or `restart`)

**Presentation helpers.** These read the server's data; they are not engines:
- `parseChessFen`, `chessTargets`, `chessPromotionChoices` (from the server's list);
- `parseDraughtsFen` (both the comma form the backend emits and the range form), `draughtsSquareToCell`, `draughtsRoutes`, `draughtsMustCapture`;
- `ludoTokenPlace`;
- `parsePuzzleBoard`;
- `gameActions` (what the rules allow now; the server still decides).

No engine is duplicated: legality comes from the server's `legalMoves` and `movableTokens`.

**Practice inference.** The payload has no `mode` (`games.service.ts:60-66`).
- Practice is inferred when one player holds every seat, there is more than one seat, and `clocksMs` is null. This matches `initState` (`play.service.ts:104-121`).
- Puzzle practice and puzzle solo-challenge **cannot** be told apart; both are `single-player`.

**Verified against the real engines.** A scratch test (outside the repository; read-only, no database) ran real `view()` output from the backend engines through `adaptGameSession`:
- chess, to checkmate;
- 30 draughts plies;
- full 2- and 4-colour Ludo games, plus an elimination;
- puzzle level advance and the finished state.

All passed.

## 7. Services and hooks

**Service** (`createGamesService`, `games.ts:625`). It provides `listMySessions`, `getSession`, `listInvitations`, `createSession`, `matchmake`, `invite`, `declineInvitation`, `join` (accept), `leave`, `start`, `move` (**`expectedSeq` required**), `resign`, `draw`, `listMoves`, `getResult` and `createRealtimeTicket`. The catalogue remains `services.games.listGames`.

Rules it enforces:
- It only offers modes that work. Chess, draughts and Ludo get practice, matchmaking and invite-friend. Puzzle gets solo-challenge and practice. Solo-challenge for two-player games is refused locally, because there are no bots (`games.service.ts:17,75`).
- A time control is sent only for invite-friend, and is validated to 60–3600 s with an increment of 0–60 s.
- Ids are validated against `^[\w-]{1,64}$`, the gateway rule. Invalid ids and invalid moves are refused **before** any request is sent.
- Each answer is checked to be for the requested session or game.
- Writes use the `auth` timeout profile and are never retried.

**Practice.** One player controls every seat, there are no clocks, and draws are refused (`play.service.ts:212`). Resigning in practice ends the game, and every player's outcome is recorded as a `draw` with reason `resigned`.

**Query keys** (`gameQueryKeys`, `games.ts:721`) are user-scoped: `['grooveli','api','user',userId,'game-session',{sessionId}]`. `clearSessionScopedQueries` removes them on logout or account switch (tested).

**Web hooks** (`web/src/lib/games/hooks.ts`; service getter `getGamesService()` in `lib/api/runtime.ts`, API mode only):

| Hook | Behaviour |
|---|---|
| `useGameSession` | The epoch guard drops late answers after an account change. `pickNewerSession` merges responses. Polling per section 8. |
| `useMyGameSessions`, `useGameInvitations`, `useGameMoves`, `useGameResult` | User-scoped, guarded, refreshed on focus. |
| `useGameActions(sessionId)` | Move, resign, draw, start, invite and leave. Single-flight; in-flight polls are cancelled before sending; the answer is merged monotonically; there is no replay. |
| `useGameLobby` | Create, matchmake, join and decline. An uncertain create refreshes the session list instead of creating a second game. |
| `useGameRealtime` | Opt-in live channel (section 9). |

**Action outcomes** (`createGameActionRunner`, `games-sync.ts:150`):
- `applied`;
- `busy` (a duplicate, refused synchronously);
- `conflict` (409: state is refreshed and the player must look again);
- `uncertain` (timeout, network, 502/504, or an unreadable 2xx: state is refreshed and **not resent**);
- `rejected` (illegal move, not your turn, game over or 429, refreshed where relevant);
- `aborted` (the account changed).

Nothing is stored in browser storage. The web QueryClient has no persister; only the mock-mode demo store persists, and games never use it.

## 8. HTTP synchronisation

Implemented in `domain/src/api/games-sync.ts` and wired in `useGameSession`.

- **Polling cadence.** Waiting and active multiplayer sessions poll every **2.5 s**. There is no polling for practice, puzzle, finished or cancelled sessions (`sessionNeedsPolling`).
- **No overlap.** TanStack de-duplicates in-flight fetches, and `retry: false` means the poll schedule is the only retry.
- **Hidden tabs.** `refetchIntervalInBackground: false` pauses polling while the tab is hidden. `refetchOnWindowFocus` reconciles when it is visible again.
- **Stopping.** Polling stops when the game finishes, on unmount, and when the user id changes, because the key changes.
- **Backoff.** `createPollBackoff` doubles the interval per consecutive failure, capped at 30 s, and never waits less than `Retry-After`. It stops permanently on 401, 403 or 404 and on contract errors.
- **While realtime is connected,** the poll is a 15 s safety net.
- **Multiple tabs.** The limiter is per user and per endpoint (section 5), so N tabs on the same game cost N × 24 per minute. Backoff and hidden-tab pausing keep this in bounds. A cross-tab leader is not implemented.

## 9. Realtime implementation

`domain/src/api/games-realtime.ts` and `useGameRealtime`. The live channel is **off unless `NEXT_PUBLIC_GAMES_REALTIME_ORIGIN` is set**.

- **Origin configuration.** `parseRealtimeOrigin` accepts an origin only: no path, query, fragment or credentials. It must be `wss:`; `ws:` is allowed only for a local backend outside production. There is no hard-coded URL. An invalid value disables the channel (`config.gamesRealtime.error`) rather than breaking the app.
- **Connection.** Each attempt gets a **fresh single-use ticket** through the proxy, then connects directly to `{origin}/api/v1/realtime/games?sessionId=…&ticket=…`. Tickets are not stored, logged or passed to callbacks (tested).
- **Messages.** Messages are zod-validated. `state` and `update` sessions are adapted, ignored if they are for another session, and merged by `seq`. `connection` updates the "players away" set; `error` is passed on.
- **Outgoing.** The client only ever sends `{type:"sync"}`. Moves go over HTTP only, so the same action can never be sent twice.
- **Stale sockets and reconnects.**
  - A generation counter ignores obsolete sockets and late ticket answers.
  - Reconnects use backoff of 1, 2, 4 and 8 s, up to 5 attempts per outage, with a lifetime cap of 20.
  - A `state` message resets the per-outage budget.
  - The client stops on 401 (signed out) or 404 (tickets not deployed).
  - There is only one socket at a time.
- **Closing.** The socket closes with code 1000 on exit (unmount), on logout or account change (the user id dependency), and on `close()`.
- **Limitations.**
  - A browser cannot see the HTTP status of a rejected upgrade (401, 403 or 404 all appear as a close), so these use the bounded retries.
  - Tickets live in backend memory, so on several instances a ticket may fail on another instance and retry.
  - There is no City presence work.

## 10. Abandonment findings

Source: `games.gateway.ts:54,153-167`; `play.service.ts:233-241`.

- The 60 s timer starts when a user's **last** socket to a session closes. A reconnect clears it. On expiry, `play.abandon` runs. That affects only **active, non-practice** sessions, and the player's outcome becomes `abandoned`.
- **Players who only use HTTP are never abandoned.** They can only lose on time.
- **A player who opened the live channel and then fell back to HTTP *is* abandoned** after 60 s. This happens even if they keep moving over HTTP, because HTTP traffic does not reset the timer. **HTTP fallback does not prevent abandonment.**
- When the channel closes on exit (navigating away, closing the tab, logout), the 60 s timer starts. The same happens when realtime fails, for example after the bounded attempts, or when a network drop lasts more than 60 s.
- Timers and rooms are in memory. A backend restart loses pending timers, so no abandonment is recorded for them.

**Recommendation (owner decision).** Keep realtime off (the default) until product decides one of two options:
- (a) accept the rule and warn players in the game UI ("leaving for more than a minute forfeits"); or
- (b) ask the backend to count HTTP activity as presence.

The infrastructure is ready either way.

## 11. Routes and components plan (not built)

| Route (web) | Purpose |
|---|---|
| `/games` | Catalogue from `resolveGameAvailability`; "Your games" (`useMyGameSessions`); invitations (`useGameInvitations`) with **Accept** (join) and **Decline** buttons. |
| `/games/[gameSlug]` | Rules summary; modes from `availableModes`; invite-friend time-control form (`validateTimeControl`); create or matchmake; lobby state (waiting players, Leave, Ludo Start). |
| `/games/[gameSlug]/play/[sessionId]` | Board, clocks, turn banner, move list, draw, resign, result; reconciliation notices for `conflict` and `uncertain`. |

- **Slugs:** `chess`, `draughts` → `checkers`, `ludo`, `grooveli-movers` → `puzzle`. Pool shows "Coming soon" only.
- **Shared components:** `GameShell`, `AvailabilityNotice` (copy in `GAME_AVAILABILITY_COPY`), `PlayersBar`, `GameClock` (counts down locally from `clocksMs` and `receivedAt`; the server stays authoritative), `TurnBanner`, `DrawOfferBar`, `ResultSummary`, `ActionStatus`, and `LobbyPanel`.
- **Boards:** accessible React SVG or CSS, keyboard-operable, with reduced-motion support:
  - `ChessBoard` (from `parseChessFen`; targets and promotion from the server);
  - `DraughtsBoard` (from `draughtsSquareToCell`; route chooser when there are several capture routes);
  - `LudoBoard` (52-square loop, yards, home columns, `ludoTokenPlace`; only `movableTokens` are selectable);
  - `MoversBoard` (from `parsePuzzleBoard`; arrow keys batch into `steps`; undo and restart).
- **City:** stays an entry point. Panels link to the web routes, and the city does not reimplement them.
- **Notification link** `/city?gameSession=<id>&invite=<inviteId>`:
  - Treat it as untrusted. `parseGameInviteLink` validates both ids or returns null, and nothing is joined automatically.
  - The city or web page loads `GET /games/invitations`. If a matching invitation exists, it shows it with Accept and Decline. Otherwise it shows "This invitation is no longer available".
  - If the user is signed out, it asks them to sign in first.

## 12. Game-by-game readiness

| Game | Foundation | Remaining for its board | Backend dependency |
|---|---|---|---|
| Grooveli Movers (puzzle) | Ready: model, moves, parser, single-player (no polling) | G03 board and controls | Deployment; enable in catalogue. Practice and solo-challenge can't be told apart in the payload. |
| Chess | Ready | Board, promotion dialog | `legalMoves` deployment (move hints are optional without it) |
| International Draughts | Ready (both FEN forms, capture routes) | Board, route chooser | Deployment |
| Ludo | Ready (2–4 colours, eliminations, start) | Board, dice | Host-only start can't be shown in advance (no host field) |
| Pool | Not playable (no engine) | — | Backend engine |

## 13. Files changed

**Modified:**
- `domain/src/api/generated/{openapi,operations,bare-responses}.ts` (regenerated)
- `domain/src/api/proxy.ts`
- `domain/src/api/index.ts`
- `domain/tests/api.test.ts`
- `domain/tests/proxy.test.ts`
- `web/src/app/api/v1/[...path]/route.ts`
- `web/src/lib/config.ts`
- `web/src/lib/api/runtime.ts`
- `web/.env.example`
- `web/tests/api-proxy-route.test.ts`
- `city/src/ui/GamesPanels.tsx`
- `city/src/ui/Directory.tsx`
- `city/src/app/App.tsx` (mock-mode notice)
- `city/tests/games.test.tsx`
- `docs/integration/DEPLOYMENT.md`

**New:**
- `domain/src/api/games.ts`
- `domain/src/api/games-sync.ts`
- `domain/src/api/games-realtime.ts`
- `domain/tests/games.test.ts`
- `web/src/lib/games/hooks.ts`
- `web/tests/games-hooks.test.tsx`
- `docs/GAMES_FOUNDATION_REPORT.md`

`docs/GAMES_INTEGRATION_ASSESSMENT.md` is from the earlier assessment and is still untracked.

Nothing outside `frontend/` was changed, no dependencies were added, and `turbo.json` needed no change.

## 14. Test results

All runs were local, with `VITE_DATA_MODE=mock` and `NEXT_PUBLIC_DATA_MODE=mock` set explicitly. No hosted requests were made; `live-smoke` stays skipped.

| Check | Result |
|---|---|
| Typecheck: domain, web, city | Pass |
| Lint: domain (`tsc`), web (`eslint .`), city (`eslint .`) | Pass |
| `api:check` | Pass: 215 operations (199 envelope, 16 bare) |
| Domain tests | 18 files passed, 1 skipped; **249 passed**, 5 skipped. This includes 30 new games tests and 7 new proxy forwarding tests. |
| Web tests | 27 files; **251 passed**. This includes 12 new hook tests and the route forwarding test. |
| City tests | 145 of 146 passed in the full run. One failure: `interiorPerformance.test.ts` ("prepares an HQ texture set…") timed out at 20 s while the web suite ran at the same time. **Re-run alone it passed (6 of 6).** That file was not changed. It is a timing flake under load. |
| Cross-check against real engine views | 4 of 4 (scratch file, not in the repository) |

Coverage of the brief's verification list:

| Brief item | Covered by |
|---|---|
| Contract and proxy recognition; wrapped and bare responses | `games.test.ts` (games contract) |
| Header injection, spoof rejection, secret non-exposure | `proxy.test.ts` (trusted visitor-IP forwarding); `api-proxy-route.test.ts` |
| State mapping | `games.test.ts` (game session models) |
| Discovery and invitations | `games.test.ts` (games service) |
| Isolation | Query keys and `clearSessionScopedQueries`; epoch discard in `games-hooks.test.tsx` |
| Duplicate prevention | Runner tests and the hook test |
| Uncertain reconciliation; `seq` conflict | Runner tests and the hook tests |
| Stale-response rejection | `pickNewerSession` test; hook "older poll" test |
| Polling lifecycle (interval, stop, hidden and visible, practice and puzzle) | Hook tests |
| Rate-limit backoff | Backoff unit test; hook 429 test |
| Ticket acquisition and renewal; reconnection; obsolete sockets; cleanup | Realtime tests (fake sockets) and the hook realtime tests |
| Availability and mock mode | Resolver test; city mock-mode panel test |

## 15. Remaining dependencies (backend, operations and product)

1. **Deployment** of `6eafbcd`. The "(new)" items in `ANSWERS.pdf` are not live until the next backend push. The hosted version was not verified, by design: no hosted requests were made.
2. **Enable games.** A platform admin uses `PUT /platform/games/{id}`. Pool must stay off.
3. **Secrets and configuration:**
   - the same `PROXY_SHARED_SECRET` on Render and Vercel;
   - `API_PROXY_CLIENT_IP_HEADER=x-real-ip` on Vercel;
   - the frontend origin in `CORS_ORIGINS`;
   - `NEXT_PUBLIC_GAMES_REALTIME_ORIGIN` only after the section 10 decision.
4. **Payload gaps** (proposed backend additions):
   - Add `mode`, `maxPlayers` and a host flag (or `createdById`) to `GameSession`. Practice is inferred today, puzzle modes can't be told apart, lobby capacity is unknown, and Ludo "Start" can't be limited to the host in advance.
   - Order `players` deterministically in `get()` and `viewFor()`. `this.session()` has no `orderBy` (`games.service.ts:151-152`); seats remain authoritative.
   - Publish per-game state schemas in OpenAPI (B10), so `api:check` can catch drift.
   - Emit a live event when a lobby activates (B4).
5. **Scaling.** Tickets (`session.service.ts:95`), WebSocket rooms and abandonment timers, and the throttler store are all in memory on one instance. Several instances need shared stores.
6. **Abandonment policy** (section 10), and whether HTTP activity should count as presence.
7. **Rate-limit sizing.** Limits are per user and per endpoint. Several tabs on the same game share 120 per minute.

## 16. Final git status

Branch `Frontend-elsuraj`, HEAD `6eafbcd` (= `origin/main`). There are no commits, pushes, merges (other than the approved fast-forward) or stashes.

```
 M frontend/city/src/app/App.tsx
 M frontend/city/src/ui/Directory.tsx
 M frontend/city/src/ui/GamesPanels.tsx
 M frontend/city/tests/games.test.tsx
 M frontend/docs/integration/DEPLOYMENT.md
 M frontend/domain/src/api/generated/bare-responses.ts
 M frontend/domain/src/api/generated/openapi.ts
 M frontend/domain/src/api/generated/operations.ts
 M frontend/domain/src/api/index.ts
 M frontend/domain/src/api/proxy.ts
 M frontend/domain/tests/api.test.ts
 M frontend/domain/tests/proxy.test.ts
 M frontend/web/.env.example
 M frontend/web/src/app/api/v1/[...path]/route.ts
 M frontend/web/src/lib/api/runtime.ts
 M frontend/web/src/lib/config.ts
 M frontend/web/tests/api-proxy-route.test.ts
?? frontend/docs/GAMES_FOUNDATION_REPORT.md
?? frontend/docs/GAMES_INTEGRATION_ASSESSMENT.md
?? frontend/domain/src/api/games-realtime.ts
?? frontend/domain/src/api/games-sync.ts
?? frontend/domain/src/api/games.ts
?? frontend/domain/tests/games.test.ts
?? frontend/web/src/lib/games/
?? frontend/web/tests/games-hooks.test.tsx
```

`git diff --check` reports no problems. The Windows line-ending warnings come from the repository's `core.autocrlf=true` setting; the per-file diffs contain only the intended changes.
