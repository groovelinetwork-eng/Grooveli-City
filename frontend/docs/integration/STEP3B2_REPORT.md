# Step 3B.2: Candidate profile and CV (report)

**Date:** 2026-11-29 · **Status:** implemented, awaiting approval · **Scope:** `frontend/` only; no backend, database or shared-package changes; nothing committed.

## Completed (API mode; mock mode unchanged)

| Feature | Route | Backend |
|---|---|---|
| Onboarding wizard; already-onboarded state; completion confirmed from the session | `/onboarding/candidate` | `POST /me/onboarding` |
| Profile: identity, visibility, avatar, personality (social only), skills, orientation, preferences, home district, interests | `/app/profile` | `GET`/`PATCH /me/profile` |
| Summary, experience, education, certifications | `/app/cv` | `PATCH /me/profile` |
| CV upload (PDF/DOCX, size check), download, remove | `/app/cv` | `POST`/`GET`/`DELETE /me/cv` |
| Privacy: presence, invitations, messages, attendee lists, discoverability | `/app/settings` | `GET`/`PATCH /me/privacy` |
| Profile completion and CV shortcut on the dashboard | `/app` | `GET /me/profile` |

The same pages serve both modes through `useProfileSource` (D83). Writes are sent once, PATCH only changed fields and are reconciled from `GET /me/profile`. CV limit D84. **Step 3B.1 follow-up:** interviewer notes and scorecards are now removed at the proxy, so they never reach the browser (D85).

## Not supported or not in this step

- Blocks, safety reports, data export and account deletion (Step 10, social and account).
- Profile photo upload: the API accepts `photoDataUrl` but the profile page has no photo control; onboarding's photo step sends it.
- Attaching a CV during onboarding: `CandidateProfileInput` has no file. Upload follows on the CV page.
- `/app/skills` challenges and career tools remain Step 4. Skills themselves are edited on the profile page.

## Tests and builds

`Full regression, run once (Step 3 close):
`
`| Check | Result |
`|---|---|
`| Domain | typecheck ✓ · lint ✓ · **151 passed** (5 live-only skipped) |
`| Web | typecheck ✓ · lint ✓ · **108 passed** |
`| City | typecheck ✓ · lint ✓ · **138 passed** |
`| Builds | city (mock) ✓ · web (mock) ✓ · API-mode city + web ✓ |
`| E2E mock suite | **7 passed** |
`| E2E API suite (mocked backend) | first run 7 of 9; **both failures were test-side and are fixed**, and the re-run passes (9 of 9 overall) |
`
`The two fixes:
`- \`api-auth.spec.ts\` still expected the Step 2 "coming to live mode" placeholder on \`/app/jobs\`, which has been live since Step 3A.
`- \`api-profile.spec.ts\` mocked the file host on the page instead of the browser context, so the download popup had no route.


New tests:
- `domain/tests/profile.test.ts` (11): minimal patches, no read-only fields, no retries, 409 onboarding, CV type/size/limit, multipart upload, download URL, proxy redaction.
- `web/tests/profile.test.tsx` (8): profile save and reconciliation, backend-only fields, load error, CV validation/upload/remove, onboarding (done and complete), privacy patch.
- `e2e/tests/api-profile.spec.ts`: profile edit → CV reject/upload/download/remove → dashboard completion (mocked backend).

**Live:** no new live checks. Step 3B.1's read-only run stands: `GET /me/cv` returned no CV, and profile-related reads returned 200. No live writes.

## Remaining limitations

- Profile, onboarding, CV and privacy writes are verified only against mocked backends.
- Comma-separated fields (roles, locations, interests) are trimmed on each keystroke, as in mock mode.
- The CV's real file types are checked again by the backend; client checks use type and extension only.

## Proposed live mutation verification (needs your authorisation)

Use one disposable candidate account, one session, run once, then restore:
1. `PATCH /me/profile` the headline, re-read it, then restore the original.
2. `POST /me/cv` a small synthetic PDF, check `GET /me/cv` and the download, then `DELETE /me/cv`.
3. `PATCH /me/privacy` one field, then restore it.
4. Apply to one open job (`POST /jobs/{id}/applications`), check `/me/applications`, then withdraw.
5. Onboarding only with a newly created account (`POST /me/onboarding` is one-time).

About 8 writes in total, all reversed except the XP awards and the withdrawn application record.

## Readiness for Step 4

**Ready.** The candidate profile, CV and applications are live in API mode. Career tools (learning, missions, skills challenges, AI career centre) can build on `useProfileSource`, `useProgress` and the user-scoped query keys.
