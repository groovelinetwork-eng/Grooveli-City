# Step 10 focused closeout

**Status:** Reviewed and corrected; stopped for owner approval. No Step 11 work started.

## Findings and corrections

- Fixed conversation deep links being discarded when the authenticated user first loaded. Conversation/message queries remain user-scoped; account changes clear the selected conversation and draft.
- Normalized account-export responses to retain only the export request reference and status. Export identity is derived from the authenticated `/me/export` endpoint; contents and private links are not stored or rendered.
- Confirmed community posts expose author display names only. No author-specific deletion control is rendered; matching names is not used to infer ownership. The backend remains authoritative for post permissions.
- Confirmed message sends retain the same idempotency key for an unchanged failed draft, create a new key when text or conversation changes, preserve failed drafts, block duplicate in-flight submissions, and are not automatically retried. Message pages are filtered to the selected conversation; read state and unread counts come from the backend.
- Confirmed account deletion requires explicit confirmation and password, does not automatically retry, locks after an uncertain result, clears the authenticated private cache after confirmed success, and navigates to `/login`. Copy reflects the documented 30-day purge, organization-record retention, and last-organization-admin restriction.
- Confirmed blocking, unblocking, privacy changes, and social mutations refresh affected social and notification queries. Personalized responses are viewer-scoped and withheld until authentication is resolved.
- Social routes are marked integrated in the route registry. API-mode pages use API services; mock messaging remains an explicit unavailable state and does not require an API provider or make API calls.

## Verified without changes

- Backend permissions govern blocking, privacy, community membership, attendee visibility, conversations, and message access; frontend filtering is not treated as authorization.
- Conversation and message pagination are wired to the backend cursors/pages. Unread counts and read receipts are not synthesized.
- Account export and deletion errors are surfaced. Writes are issued once; no live endpoints were called.
- Existing mock pages remain separate from API-mode implementations and use synthetic data.

## Focused checks

Mock data-mode variables were explicitly set to `NEXT_PUBLIC_DATA_MODE=mock` and `VITE_DATA_MODE=mock` for test commands. API-mode UI tests use the in-memory fake backend and override the app mode locally.

- Domain typecheck — passed.
- Web typecheck — passed.
- `frontend/domain/tests/social.test.ts` — 4 passed, including idempotency-header handling, conversation filtering, and per-user query keys.
- `frontend/domain/tests/account.test.ts` — 2 passed, covering authenticated export endpoint/response minimization and single-attempt password deletion.
- `frontend/web/tests/auth.test.tsx` (account privacy controls) — 2 passed, covering export confidentiality, deletion confirmation/password, duplicate prevention, private-cache cleanup, and signed-out navigation.
- `frontend/web/tests/social-closeout.test.tsx` — 2 passed, covering failed-draft key reuse/duplicate prevention and unavailable post-deletion controls.
- `frontend/web/tests/mock-social-route.test.tsx` — 1 passed, confirming mock messaging makes no API calls.
- Route registry checks in `frontend/web/tests/auth.test.tsx` — 3 passed.
- Focused web test command total — 8 passed; 28 unrelated tests were filtered out.

The earlier execution summary's three passing social tests described the pre-closeout `social.test.ts` suite. That suite now contains four passing cases; the account and UI tests above are additional closeout coverage.

## Remaining backend limitations

- Community post authors have no authoritative author ID, so post deletion is unavailable for all users even though the endpoint exists. No delete control or name-based ownership inference is provided.
- Messaging is REST-only: no realtime delivery, presence, typing, editing, or message deletion. Backend authorization and idempotency remain required.
- Account deletion is soft deletion followed by documented purge/retention behavior; the backend may reject deletion for the last organization administrator.
- Blocking and privacy effects depend on backend enforcement. Frontend invalidation only refreshes views; it does not provide authorization.

No full regression suite, production build, browser automation, live API verification, social mutation, export, or account deletion was run.

## Final lint correction

- Files corrected: `frontend/web/src/app/(public)/social/page.tsx`, `frontend/web/src/app/(public)/social/people/page.tsx`, `frontend/web/src/app/(public)/social/communities/[communityId]/page.tsx`, `frontend/web/src/app/(public)/social/events/[eventId]/page.tsx`, `frontend/web/src/app/(public)/social/invitations/page.tsx`, `frontend/web/src/app/app/settings/page.tsx`, and `frontend/web/src/components/social/api-social-views.tsx`.
- The five social routes keep mode selection in wrappers without conditional hooks and render separate API/mock components. Dynamic route parameters are resolved unconditionally in the wrapper and passed to the selected child.
- Removed the unused `PrivacyPresenceCard` import and messages-page router; the people-page router remains for its conversation-navigation action.
- Stabilized the read acknowledgement effect with the mutation's stable `mutate` callback. It now requires an authenticated user, the selected conversation in that user's backend conversation page, loaded messages, and a positive backend unread count; a per-conversation guard prevents repeat acknowledgements.
- `pnpm --filter @grooveli/web lint` — passed, zero errors and zero warnings.
- `pnpm --filter @grooveli/web typecheck` — passed.
- Focused simulated tests — 9 passed across `tests/social-closeout.test.tsx`, `tests/mock-social-route.test.tsx`, and `tests/social-route-modes.test.tsx`. Mock data-mode variables were explicitly set.

The lint correction did not rerun full regression, production builds, Playwright, or live API operations. Existing backend limitations above remain unchanged.
