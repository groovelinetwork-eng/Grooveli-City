# Step 4B: AI career centre and notifications (report)

**Date:** 2026-11-30 · **Status:** implemented, awaiting approval · **Scope:** `frontend/` only; no backend, database or shared-package changes; nothing committed.

## Completed (API mode; mock mode unchanged)

| Feature | Where | Backend |
|---|---|---|
| Assistant conversation: history, send, clear, suggested prompts | `/app/career-center` | `GET`/`DELETE /me/assistant/thread`, `POST /me/assistant/messages` |
| Job suggestions in replies, with live fit | `/app/career-center` | `GET /jobs/{id}`, `GET /me/job-matches/{id}` |
| Assistant-proposed applications: confirm, then submitted and skipped results | `/app/career-center` | `POST /me/assistant/confirm-applications` |
| Notifications: list, unread filter, kind filter, paging, mark read, mark all read, open a safe link | `/app/notifications` | `GET /me/notifications`, `POST /me/notifications/read` |
| Header bell with the unread count (candidate and organisation shells) | app shell | `GET /me/notifications?unread=true` |
| Notifications card on the dashboard | `/app` | the same reads |

Decisions D87 (safe assistant rendering, single send, 503 handling, idempotent confirmation) and D88 (allow-listed links, authoritative unread count, no polling).

## Unsupported or limited

- **Streaming and real-time:** no streaming replies or real-time notifications; the backend offers neither, and none were added.
- **Kind filters:** the API filters only by unread, so kind filters apply to the loaded page.
- **Rich formatting:** assistant replies are plain text, with no Markdown.
- **Live verification:** no assistant AI request was made live (chargeable and not authorised). Availability depends on the backend's AI configuration; without it, the page shows "not available".

## Tests and builds

Full regression, run once (Step 4 close); every check passed on the first run:

| Check | Result |
|---|---|
| Domain | typecheck ✓ · lint ✓ · **161 passed** (5 live-only skipped) |
| Web | typecheck ✓ · lint ✓ · **118 passed** |
| City | typecheck ✓ · lint ✓ · **138 passed** |
| Builds | city (mock) ✓ · web (mock) ✓ · API-mode city + web ✓ |
| E2E mock suite | **7 passed** |
| E2E API suite (mocked backend, includes the Step 3B–4B journeys) | **11 passed** |


New tests:
- `domain/tests/assistant.test.ts` (6): single send, 503 → unavailable, local length checks, idempotent confirmation, unread total, mark read bodies, safe links, user-scoped keys.
- `web/tests/assistant.test.tsx` (4): double send → one request, HTML in replies rendered as text, 503 message with draft kept, confirmation once with key, bell count, mark read and mark all read, unsafe link dropped.
- `e2e/tests/api-assistant.spec.ts`: assistant reply → bell → notification "Open" → applications, with the count reaching 0 (exactly 2 writes).

**Live:** none. Existing evidence stands; no live writes and no AI requests.

## Remaining limitations

- All Step 4 writes (claims, attempts, modules, assistant messages, confirmations, mark read) are verified against mocked backends only.
- The assistant's usefulness depends on the backend's AI configuration and its 30/hour limit.

## Readiness for Step 5

**Ready.** Step 4 is complete in API mode: career development, the assistant and notifications. The candidate side is fully integrated; Step 5 can start on the organisation workspace.
