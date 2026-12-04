# Step 4A: Career development and progression (report)

**Date:** 2026-11-30 · **Status:** implemented, awaiting approval · **Scope:** `frontend/` only; no backend, database or shared-package changes; nothing committed.

## Completed (API mode; mock mode unchanged)

| Feature | Route | Backend |
|---|---|---|
| Missions with backend objective progress; claim once when complete | `/app/missions` | `GET /career/missions`, `POST /me/missions/{id}/claim` |
| Skill challenges: server scoring with answer review; "XP earned" from XP events | `/app/missions` | `GET /career/challenges`, `POST …/attempts` |
| Career assessment (questions from the backend) | `/app/missions` | `GET`/`POST /career/assessment` |
| Interview simulation (rule-based self-check; the backend records it and decides XP) | `/app/missions` | `POST /career/interview-simulations` |
| XP, level and XP ledger | `/app/missions`, dashboard | `GET /me/progress` |
| Courses with module progress; gap-skill ordering from real matches | `/app/learning` | `GET /career/courses`, `PUT`/`DELETE /me/courses/{id}/modules/{n}` |
| Skills: edit, levels, in-demand skills, challenge XP | `/app/skills` | `PATCH /me/profile`, `GET /me/job-matches` |
| Achievements and career stats | `/app/achievements` | `GET /me/achievements` and existing reads |
| Career card on the dashboard | `/app` | the same reads |

Server-authoritative progression: D86. The interview simulation component is now shared by both modes (`components/career/interview-simulation.tsx`); its result shows only after it has been recorded.

## Unsupported or not in this step

- **Career paths:** there is no career-path endpoint. Progression is shown as level, XP, missions and learning.
- **Challenge attempt history and best score:** there is no endpoint. Only the XP-earning attempt appears, via XP events.
- **Verified skill levels:** none; skills are self-rated.
- **Not started (Step 4B):** the AI career centre (`/app/career-center`) and notifications.

## Tests and builds

`| Check | Result |
`|---|---|
`| Domain | typecheck ✓ · lint ✓ · **155 passed** (5 live-only skipped) |
`| Web | typecheck ✓ · lint ✓ · **114 passed** (after updating one registry assertion for the newly integrated routes) |
`| Builds | web (mock) ✓ · API-mode city + web ✓ |
`| Simulated career journey | **1 passed** (first run failed on a test-side \`check()\`; the checkbox ticks only after the server confirms, so the test now clicks and waits) |


New tests:
- `domain/tests/career.test.ts` (4): mission mapping and claimability, server-scored attempts, writes and conflicts, contract checks and user-scoped keys.
- `web/tests/career.test.tsx` (6): claim once (double click) with refetched XP, 409 reconciliation, server-scored challenge review, course module PUT, backend unlocks, error vs empty.
- `e2e/tests/api-career.spec.ts`: claim → challenge → course → dashboard → achievements, on the API-mode build with a mocked backend (exactly 3 writes).

**Live:** none needed. The contracts and the backend's mission `done` keys were confirmed from the OpenAPI document and the backend source. Earlier live evidence stands: `GET /me/progress` returned 200 with a level in Step 3B.1. No live writes. Full regression is deferred to Step 4B, as instructed.

## Remaining limitations

- Writes are verified against mocked backends only.
- The interview simulation score is a rule-based self-assessment, labelled as such.
- Dashboard and achievement stats issue a few small reads (offers + hired use `pageSize=1` totals).
