# Games Hub, Invitations and City Games Zone — Implementation Report (Assignment G06)

Date: 2026-12-10 · Scope: `frontend/` only · Status: implemented and verified with controlled fixtures; **not committed**. Waiting for owner review before G07 (Final Games Acceptance and Release Handover).

## 1. Repository baseline

| Item | Value |
|---|---|
| Branch | `Frontend-elsuraj` |
| HEAD | `6eafbcd` (feat(games): integration support for the frontend proxy) = `origin/main` |
| Backend changes since G05 | None. `backend/` and `packages/` have no diff. |
| Working tree at start | G02–G05 work uncommitted. The owner's one-line `README.md` change is preserved and untouched. |

## 2. Contract verification (G06-01)

The facts below were read from the backend source and the generated OpenAPI operations. No endpoint, payload or response type was invented.

### Creating a friend table and inviting

| Purpose | Operation | Notes |
|---|---|---|
| Create a friend table | `POST /games/{gameId}/sessions` `{mode:'invite-friend'}` | The existing create operation. No separate "create invitation" endpoint exists, and none was invented. |
| Invite a connection | `POST /games/sessions/:id/invitations` `{connectionId}` → `{inviteId}` | See the error list below. |

The invite call can fail with:
- **403** "You can only invite your connections";
- **409 CONFLICT** "Already invited";
- **409 NOT_ALLOWED_IN_STATE** "This session is not taking invitations" (the table is a matchmaking table, or no longer waiting);
- **404** when the caller is not a player at the table.

The backend's notification link is `/city?gameSession=…&invite=…`.

### Joining
- `POST /games/sessions/:id/join` needs an invitation (or a matchmaking table); otherwise it returns 404.
- It returns 409 when the table is full or has started.
- It returns the session if the caller is already a player.
- The table activates by itself when it fills.

### Reading sessions and invitations
- `GET /games/sessions/:id` returns 404 to non-players, so an invitee can't preview a table. Deep links are therefore resolved only through `GET /games/invitations`.
- `GET /games/invitations` lists only waiting tables the caller hasn't joined: at most 100, newest first. Each item carries `maxPlayers`.
- `GET /games/sessions` returns at most 50, ordered by `updatedAt` descending. It has no paging and no timestamps.
- The session payload has no `mode`, `maxPlayers`, host or `updatedAt`.

### Declining and leaving
- Decline deletes the invitation; 404 if it is already gone.
- Leave by the creator of an invite-friend table, or by the last player, cancels the table and deletes its invitations.
- Invitations never expire.

### Social
- `GET /me/connections` returns ids only (`profileId`, `status`, `direction`).
- Names come from `GET /social/people`: discoverable profiles only, wrapped as `{items, page, pageSize, total}`, at most 100 per page.

### How failures are classified

The existing action runner maps responses as follows:

| Response | Outcome |
|---|---|
| 409 CONFLICT | `conflict` |
| Invalid state, 403, 404 | `rejected` (with the reason) |
| 502 / 504 | `uncertain` (never retried automatically) |

### Draughts release blocker (G06-04)

The Draughts capture defect found in G04 is still in the backend engine. The frontend hardcodes nothing to hide or show Draughts: availability comes only from the catalogue.

**Recommendation to the owner:** keep International Draughts `coming-soon` on the platform until the backend fixes the defect. The screenshot `11-disabled-game` shows how a disabled card looks.

## 3. Architecture

| Layer | What G06 adds |
|---|---|
| `frontend/domain` | `CityIntent` gains `openGames`, `openGame`, `openGameInvitations` and `openGameHistory`. `intentToPath` builds `/games`, `/games/{slug}`, `/games/invitations?gameSession=&invite=` (ids validated against `^[\w-]{1,64}$`; it throws when unsafe) and `/games/history`. `GAME_WEB_SLUGS` is the single slug map. `/games` is added to the safe return prefixes. |
| `web/src/lib/games/hub.ts` | Pure view-model helpers: session summaries from the seat map, history entries, invitation lines and feedback, invite-outcome mapping, connected-friend resolution, deep-link resolution. |
| `web/src/lib/games/hooks.ts` | `useGameLobby().invite(sessionId, connectionId)`: single-flight, never resent automatically. |
| `web/src/components/games/hub/` | `GamesHub`, `MyGames`, `InvitationList` / `InvitationsPage`, `GameHistoryPage`, the friend-invite components and the card art. |
| `web/next.config.mjs` | `/city?gameSession=…` redirects to `/games/invitations` with the query preserved: non-permanent, and only when that query key is present. |
| `frontend/city` | `GameInviteForward`; Games Zone panels link to the web Hub; a directory summary. |

The data layer is the existing TanStack Query hooks and the typed service adapters. Mock and API modes work as before.

## 4. Games Hub (G06-02, G06-03)

`/games` is now the Games Hub.

**Catalogue.** It shows one card per game: Grooveli Movers, Chess, International Draughts, Ludo and Pool. Each card has:
- original SVG art, reusing the in-game piece art, with new art for Pool;
- a category and the number of players;
- a tagline;
- a status badge;
- the platform message.

**Availability.** It comes only from the catalogue: Play when available, Sign in when sign-in is required, About otherwise. Pool always shows Coming soon and has no action.

**Side panel.** Continue playing (5 tables), Invitations (3), Play with friends, and Past games.

**Summary strip.** It counts tables and invitations and links to both sections.

There are no computer opponents, ratings or leaderboards. A signed-out visitor sees the catalogue and a sign-in panel; mock mode says so on the page.

## 5. My Games (G06-05)

**Status and players.** These come from `status` and the **seat map**, never from player order. Rows read "You" first, then the other players.

**What is not shown.** Mode, host and capacity are not in the payload, so they are not inferred.

**Actions:**
- Resume, or "Play your turn" when it is the viewer's turn.
- Open lobby for waiting tables.
- **Leave** for waiting tables only, with an inline confirmation. After a successful leave the row becomes inert ("You left this table"), so a second request can't be sent.

**Never auto-creates.** No table is created by visiting the Hub, a game page or a link.

**Ordering.** Tables where it is your turn come first; the rest keep the server's order (`updatedAt` descending).

## 6. Friend invitations (G06-06)

**Play with friends** opens a dialog.

**Choosing the game.** Only available games are offered. If you already have a waiting table for that game, creation is blocked and the dialog offers *Open the lobby*, so you invite into the existing table instead of opening a second one.

**Choosing friends.** The picker searches your connections by name, combining connections (ids) with people search (names). Notes:
- It caps the selection at the open seats.
- It says how many connections are hidden because their profiles aren't discoverable.
- It has explicit no-connections, loading and error states.

**Sending:**
1. Create the friend table with `POST /games/{gameId}/sessions {mode:'invite-friend'}`.
2. Send one invitation per friend, in sequence.

**Partial success.** Each friend gets their own result:

| Result | Meaning |
|---|---|
| sent | Invitation created |
| already | 409 CONFLICT, already invited |
| not-connected | 403 |
| closed | Invalid state or 404. Remaining sends stop. |
| uncertain | 502/504. Not retried; the summary asks the player to check the lobby. |

The table already exists, so recovery always goes through **Open the lobby**. From there, more friends can be invited with the lobby invite form. If creating the table itself is uncertain, no invitations are sent.

**Wording.** "Invitation sent" means the invitation was *created*. Nothing claims it was delivered, seen or read.

**Account switch.** The forms are keyed by the signed-in user id, so a different account never sees another user's selection or results.

## 7. Pending invitations (G06-07)

`/games/invitations` and the Hub panel list invitations from `GET /games/invitations`. Each shows:
- the inviter's name when it resolves, otherwise a neutral "A connection";
- the game;
- the seats;
- when it was sent.

**Accept** joins the table and then opens the game page. It is single-flight, and the item locks while the game opens.

**Decline** removes the item immediately, so it can't be declined twice. The confirmation stays in a live region even when the list becomes empty. This was a real bug found and fixed by a unit test.

A Refresh button and an empty state are provided.

## 8. Waiting lobby (G06-08)

The waiting lobby now has an **Invite connections** toggle. It uses the same picker, excluding players already at the table.

The wording is neutral. A short note explains that tables opened with *Find players* don't take invitations. The page doesn't guess the mode: the refusal shows only if the backend returns it. The page also explains that the table stays under Continue playing in the Games Hub. Existing lobby behaviour (start, leave, auto-refresh) is unchanged.

## 9. History (G06-09)

`/games/history` lists finished and cancelled tables. It reuses the result summaries from each game (chess and draughts `summariseResult`, Ludo `summariseLudoResult`); cancelled tables read "Cancelled".

Links read View result or View. The page states that only the 50 most recent tables are returned, because the backend has no paging.

## 10. Deep link `/city?gameSession=&invite=` (G06-10)

The link is treated as **untrusted input**.

**Web.** `next.config.mjs` redirects `/city` (or `/city/`) **only when `gameSession` is present** to `/games/invitations`, keeping the query.

**City app.** If the link reaches the city build directly, `App` checks it with `parseGameInviteLink`. A valid link renders a small forward that calls `location.replace(webHref({type:'openGameInvitations', …}))`. The 3D scene and its assets are not loaded.

**On `/games/invitations`:**
- Ids are validated with `^[\w-]{1,64}$`. A bad link shows a neutral notice and joins nothing.
- The link is **resolved only against the viewer's own invitations and sessions**. The result is *pending* (list that invitation first, highlighted, and require an explicit Accept), *joined* (link to the game), or *unavailable* (a neutral message that reveals nothing about the table).
- **Nothing is joined automatically.**
- Signed-out visitors get a sign-in link whose `next` is rebuilt from validated ids only. `safeReturnPath` accepts `/games/...` and rejects look-alikes such as `/gamesx`, so there is no open redirect.

## 11. City Games Zone (G06-11, G06-12)

**Links to the web.** Every link uses the existing `webHref` helper with the `plaza` return district.

**Game panel:**
- Ready and playable: "▶ Play {title} on Grooveli web".
- Otherwise: a disabled Play button.
- Always: "Your games and invitations" and "All Grooveli games".

**Games Hub panel.** Links to the Hub, invitations and history.

**Directory.** The 2D directory shows a Games Zone summary built from the catalogue.

**Names and modes.** Titles now match the web: Grooveli Movers, International Draughts, Pool. Mode labels read Invite friends, Find players, Solo run.

**Round trip.** City → Hub → game → "Back to the city" (the existing `useCityHref`), and the Hub has a "Visit the Games Zone in the city" link. The Playwright tests cover this round trip.

**Not changed:** the 3D sign labels and textures still read "Checkers", "Puzzles" and "8-Ball Pool". Changing them is outside this assignment, which rules out an unrelated city redesign. They are listed for G07.

## 12. Security (G06-13)

- Every id that comes from a URL is validated before use and never echoed into HTML or a redirect.
- Return paths go through `safeReturnPath`; redirects are path-only and same-origin.
- Invitation details come only from the viewer's own authenticated responses. A stale, foreign or invented link gets the same neutral "unavailable" message.
- Mutations are single-flight; uncertain outcomes are never retried automatically.
- No secrets, tokens or cookies are read or logged by the new code. No WebSocket is opened.

## 13. Accessibility (G06-14)

- The catalogue is a labelled list. Each Play link has a full accessible name ("Play Chess").
- Status is given as text, never colour alone.
- The invite dialog uses the existing `Dialog` widget, a native modal dialog, so focus stays inside it. Checkboxes carry labels, and the selection limit is in the search hint ("Choose up to N connections").
- Feedback is in polite live regions. Decline and leave confirmations survive the list re-rendering.
- The invitation a deep link points at is listed first and highlighted, and a status message describes it. Focus isn't moved automatically.
- Motion respects `prefers-reduced-motion`. The layout reflows to one column on phones; the Playwright phone test asserts no horizontal overflow.

## 14. Performance (G06-15)

| Route | First Load JS (mock and API builds) |
|---|---|
| `/games` | 232 kB (was 198 kB) |
| `/games/[gameSlug]` | 229 kB |
| `/games/[gameSlug]/play` | 240 kB (was 230 kB) |
| `/games/history` | 209 kB |
| `/games/invitations` | 222 kB |

- There is no Three.js in any games route chunk; both `.next` and `.next-api` were scanned.
- The invitation forward in the city app returns before the scene is lazy-loaded.
- People search is debounced and capped at one page of 100. Queries are shared through TanStack Query.

## 15. Tests and builds (G06-16)

| Check | Result |
|---|---|
| Web unit (`vitest`) | 31 files, **412 pass** (was 374); `games-hub.test.tsx` has 38 tests |
| Web `tsc` / `pnpm lint` | Clean |
| Domain unit | **250 pass**, 5 skipped; `tsc` clean |
| City unit (`VITE_DATA_MODE=mock`) | 21 files, **153 pass**; lint and typecheck clean |
| Web build, mock (`NEXT_PUBLIC_DATA_MODE=mock`) | Pass |
| Web build, API (`pnpm build:api`) | Pass |
| City asset preparation (`pnpm city:prepare`, mock) | Pass; the private-marker check is OK |
| Playwright `api-games-hub.spec.ts` | **6/6** (5 tests plus the phone run) |
| Full Playwright API suite | **48/48** |

**Playwright friend flow.** Two independent browser contexts play two accounts against a stateful route-level fixture of the verified contract. The test covers:
- invite, then accept through the notification link;
- a move that syncs to the other account;
- both players resuming from the Hub;
- decline, and cancellation by the host;
- stale, invalid and signed-out links;
- history;
- the City Games Zone directory;
- the phone layout.

It also asserts that no WebSocket is opened and that no city or 3D assets are requested on web game routes.

**Movers spec.** One selector in `api-movers.spec.ts` was made `exact`, because the Hub's new "Play Grooveli Movers" link matched it as a substring. Behaviour is unchanged.

**Real bugs found by the new tests and fixed:**
- a second Leave request could be sent after success;
- an invitation could be declined twice;
- the decline confirmation disappeared when the list emptied.

## 16. Screenshots (§20)

The screenshots are in `frontend/e2e/visual/out/g06-games-hub/` (gitignored):

| File | Shows |
|---|---|
| `01-hub` | Hub (desktop, plus phone) |
| `02-catalogue` | Catalogue |
| `03-active-sessions` | Active sessions |
| `03-pending-invitations` | Pending invitations |
| `04-friend-selection` | Friend selection |
| `05-invitation-sent` | Invitation sent |
| `06-accept-invitation` | Accepting an invitation (desktop, plus phone) |
| `07-waiting-lobby` | Waiting lobby |
| `08-history` | History |
| `10-city-games-zone` | City Games Zone |
| `10-city-game-panel` | City game panel |
| `11-disabled-game` | A disabled game card |
| `12-cancelled-invitation` | A cancelled invitation |
| `12-invalid-invitation` | An invalid invitation link |

There is no file numbered 09. The city screenshots are of the non-3D directory, because the test environment has no WebGL.

## 17. Files

**Domain:**
- `src/types.ts`
- `src/navigation.ts`
- `src/api/access.ts`
- `tests/domain.test.ts`
- `tests/auth.test.ts`

**Web, new:**
- `src/lib/games/hub.ts`
- `src/components/games/hub/`: `games-hub.tsx`, `my-games.tsx`, `invitations.tsx`, `game-history.tsx`, `friend-invite.tsx`, `hub-art.tsx`
- `src/app/(public)/games/invitations/page.tsx`
- `src/app/(public)/games/history/page.tsx`
- `tests/games-hub.test.tsx`

**Web, changed:**
- `src/lib/games/catalogue.ts`
- `src/lib/games/hooks.ts`
- `src/components/games/games-catalogue.tsx`
- `src/components/games/multiplayer/waiting-lobby.tsx`
- `src/components/games/game-gates.tsx`
- `src/app/(public)/games/page.tsx`
- `next.config.mjs`
- `src/app/globals.css`

**City:**
- `src/services/games.ts`
- `src/ui/GamesPanels.tsx`
- `src/ui/Directory.tsx`
- `src/app/App.tsx`
- `src/styles.css`
- `tests/games.test.tsx`

**E2E:**
- `tests/api-games-hub.spec.ts` (new)
- `playwright.api.config.ts`
- `tests/api-movers.spec.ts` (one selector)

**Docs:** this report.

## 18. Backend issues and dependencies

1. **Sessions lack `mode`, `maxPlayers` and host.** My Games can't show seats as "2 of 4" or who can start. Invitations carry `maxPlayers`, but sessions don't. *Asked:* add these fields (or `canStart`) to the session payload.
2. **Connections have no names.** Names depend on `/social/people`, which returns only discoverable profiles. Some connections can't be invited by name; the picker says how many are hidden. *Asked:* include a display name with each connection, or offer a connections-with-profiles read.
3. **The session list has no timestamps and no paging.** Sorting relies on the server's order; history is capped at 50.
4. **Invitations never expire.** Old invitations to waiting tables stay pending until the table fills or is cancelled.
5. **The invitee can't preview a table.** `GET /games/sessions/:id` returns 404 to invitees, so deep links resolve only through the invitation list. This works, but it means a full page load per link.
6. **Draughts capture defect.** It is a release blocker: keep International Draughts disabled until the backend fixes it.
7. **Platform switches.** Which games are available is a platform-admin decision (`PUT /platform/games/{id}`). Nothing here changes it.
8. **City links depend on deployment configuration.** `VITE_WEB_URL` must be set for each deployment (see `DEPLOYMENT.md`); otherwise the links point at `localhost:3000`.
9. **3D sign labels.** The 3D signs still say Checkers, Puzzles and 8-Ball Pool. This is frontend city art, deferred to the owner's decision in G07.
10. **Realtime stays off.** HTTP polling only, as in G03–G05.

## 19. Readiness

**The Games Hub, invitations, history and City Games Zone are ready for owner review.**

Controlled acceptance covered:
- two accounts in independent contexts;
- invite, accept, decline and cancellation;
- partial invite results;
- stale and invalid links;
- history;
- city navigation;
- the phone layout.

All four game interfaces from G02–G05 are preserved, and their tests pass.

**Hosted verification is separate and not done.** No hosted API was contacted, and no real invitation, join or notification was exercised. Hosted acceptance (real connections, notification delivery, concurrent joins, platform switches) is part of G07.

## 20. Final Git status

All G02–G06 work is uncommitted.
- **Tracked files modified:** the same set as at the start of G06, plus the G06 edits to existing files (§17). `README.md` still has only the owner's line.
- **New G06 files:** untracked under `frontend/`.
- `next-env.d.ts`, `backend/` and `packages/` are unchanged.

Nothing was committed, pushed or deployed.
