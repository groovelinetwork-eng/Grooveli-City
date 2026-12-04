# Integration decision records

These are the frontend integration decisions (roadmap Steps 1–12). They continue the numbering of the project decision log `docs/DECISION_LOG.md`, which is git-ignored with the other handoff documents. This file is the tracked copy for integration work.

## Step 1: integration foundation (2026-11-28)

| # | Decision | Rationale | Reversible? |
|---|---|---|---|
| D55 | **Canonical API foundation in `@grooveli/frontend-domain/api`** (`frontend/domain/src/api/`), shared by web and city. It extends the existing frontend-owned package rather than adding a new one, and contains:<br>• a fetch-based typed REST client and the error model;<br>• a connectivity monitor;<br>• adapters and mock + API services;<br>• query conventions, the session model and view states.<br>Server-only pieces (proxy and full operation catalogue) live at `/api/proxy`. | The master scope prefers extending an existing package. The browser-safe vs server-only split keeps private route names out of the city bundle. No custom networking framework. | Yes |
| D56 | **OpenAPI types generated with `openapi-typescript` 7.13.0** from `backend/api/openapi/openapi.json`, plus a generated operation catalogue and envelope-exception set (`scripts/generate-api.mjs`, `api:generate` / `api:check`). Response unwrapping follows the documented contract per operation: 198 enveloped, 7 bare (`/games`). | Types only, with no runtime cost; reproducible; no hand-written contracts; `data` is never unwrapped blindly. | Yes |
| D57 | **TanStack Query v5** (5.107.1, pinned with `@tanstack/query-core` 5.107.1) for server state in both apps.<br>• **Client:** one QueryClient per mounted app, via `useState`.<br>• **Keys:** `[grooveli, mode, scope, userId?, orgId?, resource, params?]`.<br>• **Retries:** queries retry only transient failures of idempotent requests, at most twice; mutations never auto-retry.<br>• **Cleanup:** helpers handle logout, user, organisation and mode changes. | Master scope §5 and §9. Pinned to a release at least 2 weeks old, with both packages resolving to one query-core. | Yes |
| D58 | **Same-origin `/api/v1` proxy:** a shared handler (`api/proxy.ts`), a Next.js route (`src/app/api/v1/[...path]/route.ts`) and a Vite dev/preview plugin (`frontend/city/vite.api-proxy.ts`).<br>• **Upstream:** the server-only `API_PROXY_TARGET`.<br>• **Forwarding:** documented operations only; header and cookie allow-lists; `Set-Cookie` limited to `grooveli_session`, with `Domain` stripped.<br>• **CSRF:** a same-origin check for unsafe methods, then forwarding without `Origin`.<br>• **Caching:** non-public responses are marked `private, no-store`. | The backend cookie is httpOnly and SameSite=Lax. Serving the API from the frontend origin makes it first-party for web and city (city is served under /city). A Next.js rewrite would forward the browser Origin, which the backend's CSRF check rejects, along with the cookie Domain. | Yes |
| D59 | **Data-mode guard:** `NEXT_PUBLIC_DATA_MODE` / `VITE_DATA_MODE` must be set explicitly for production deployments (`VERCEL_ENV=production` or `GROOVELI_DEPLOY_ENV=production`). API mode through the proxy also requires `API_PROXY_TARGET`. Local builds still default to mock. | Production must not silently default to mock. **Action:** set these variables on Vercel before the next production deploy (see DEPLOYMENT.md). | Yes |
| D60 | **API mode hides unintegrated features:**<br>• a route registry plus `IntegrationRouteGate` shows "Integration pending";<br>• the legacy generic `POST /{group}/{operation}` adapter is replaced by a stand-in that rejects without network calls;<br>• the city bridge is not written in API mode. | Mock business records must never appear to be live data. Mock mode is unchanged. | Yes |
| D61 | Cold-start strategy: 30 s timeout, slow signal after 4 s, two query retries, no keep-alive. | Observed a 62 s first request. | **Superseded by D64** |
| D62 | **Session foundation without auto-selection:** `resolveOrganizationContext` reports `selection-required` when `activeOrganizationId` is null, even with a single membership. A 401 from `GET /auth/session` means anonymous. Cookie presence is never treated as authentication. | Step 0B: the active organisation is null after login (BCR-08), and organisations must not be switched automatically. | Yes |
| D63 | **Development harness** at `/dev/integration` (404 in production unless `NEXT_PUBLIC_ENABLE_INTEGRATION_HARNESS=true`). | Demonstrates the representative reads without migrating feature modules. | Yes |

## Step 1 closeout (2026-11-29)

| # | Decision | Rationale | Reversible? |
|---|---|---|---|
| D64 | **Coordinated timeout policy** (`api/timeouts.ts`):<br>• **Browser profiles:** `read` 20 s, `coldStart` 60 s, `auth` 30 s, `transfer` 60 s.<br>• **Proxy:** upstream 55 s (`API_PROXY_TIMEOUT_MS`, capped at 55 s); route `maxDuration` 60 s.<br>• **Profile choice:** `coldStart` applies automatically when no real backend response was seen in 10 minutes. Gateway 502/503/504 don't count as responses.<br>• **Body:** the deadline covers reading the response body.<br>• **Writes:** a write that times out is `outcomeUnknown` and is never retried. | The previous 30 s browser timeout abandoned requests the server would complete, which is risky for login. The 65 s proxy timeout and 70 s duration exceeded the historical Hobby function limit. With these budgets each layer fails before the one above it, so the browser receives a structured, retryable 504 at about 55 s, and the retry lands after the ~62 s cold start. | Yes |
| D65 | **On-demand readiness, `client.ensureReady()`:** one `GET /health`, at most 2 attempts, single-flight, immediate when warm, never repeated in the background. Step 2 calls it before login. | Ensures non-idempotent auth requests hit a warm server without permanent keep-alive polling. | Yes |
| D66 | **Connectivity distinguishes `waking` (slow while cold) from `slow` (slow while warm) and `unreachable`.** The banner and states show different copy for each. | The UI can tell a slow server apart from a failed request. | Yes |
| D67 | **Tracked docs location `frontend/docs/integration/`**, with one narrow root `.gitignore` exception (`!/frontend/docs/`). The root `docs/` folder stays ignored. | Integration docs must be version-controlled; the root ignore rule is kept as it is. | Yes |
| D68 | **Reproducible city-through-web serving:** `pnpm --filter @grooveli/web city:prepare` (build + copy) or `city:copy` (copy an existing build) produce `web/public/city/`, which is git-ignored. The Playwright web server runs `city:copy` before `next start`. | `next start` serves `/city` statically in production mode (as on Vercel); the e2e config previously relied on an undocumented manual copy. | Yes |
| D69 | **API-mode containment of remaining fixture data:**<br>• **Web:** the middleware no longer treats the demo cookie as a sign-in; `/dashboard` is gated; the city link carries no demo avatar.<br>• **City:** `pendingWorldData()` keeps building branding only; panels show "Coming to live mode"; HQ, mall and AI Center screens show "Live listings coming soon"; the demo bridge and named simulated people are not used.<br>• **Mock mode is unchanged.** | Unintegrated dynamic business data must not appear live. Static geometry and branding remain. | Yes |

## Step 2: authentication and sessions (2026-11-29)

| # | Decision | Rationale | Reversible? |
|---|---|---|---|
| D70 | **Auth service in the shared domain package** (`createAuthService`, `api/auth.ts`), using the canonical client:<br>• readiness (`ensureReady`) before every auth write, with the `auth` timeout profile;<br>• login and signup are always **confirmed through `GET /auth/session`**;<br>• a write with an unknown outcome is resolved by at most 2 session reads, never by resending;<br>• logout never throws and reports `serverConfirmed`. | A 200 is not proof that the browser kept the cookie. Login must not be repeated, because of the rate limit and lockout. | Yes |
| D71 | **Web session lives only in the TanStack cache** (`ApiAuthProvider`). States: loading, authenticated, anonymous, expired, unavailable, error.<br>• **Re-checks:** on window focus, after any 401 from a private request (cache error bus), and on same-origin cross-tab events (`BroadcastChannel`). No polling.<br>• **Identity changes:** advance a session epoch and reconcile caches.<br>• **Never stored:** credentials or session state in Zustand or browser storage. | Backend-authoritative sessions; a network failure is never treated as signed out. | Yes |
| D72 | **Route protection:**<br>• **Middleware (API mode):** only checks that the backend cookie is *absent*, and redirects to `/login?next=…` with no network call. The demo cookie is ignored.<br>• **`AuthBoundary`:** confirms the session with the backend before rendering anything private.<br>• **`RouteAccessGate`:** permissions come from the same specs as the org navigation.<br>• **Return paths:** `safeReturnPath` allows internal paths only and strips sensitive parameters. | No navigation blocks on a cold backend; no flash of private content; no open redirects; the nav and the gate can't disagree. | Yes |
| D73 | **Organisation context:** an organisation is never auto-selected, even with one membership; selection happens on `/select-organization` and from the header switcher.<br>• **Switch flow:** check membership in the session → readiness → `PUT /auth/session/active-organization` → confirm with `GET /auth/session` → epoch and cache reconcile → navigate.<br>• **Failure:** a 403 re-checks the session. | Step 0B: the active organisation is null after login; the master scope forbids local-only switches. | Yes |
| D74 | **Authenticated shell in API mode:**<br>• `AppShell` shows real identity, roles, the switcher and verified sign-out;<br>• `/app` and `/org` show only session data (identity, memberships, roles, permissions);<br>• other pages keep "coming to live mode" *inside* the shell;<br>• mock mode keeps personas, demo badges and demo data. | Real identity now, with no invented statistics. | Yes |
| D75 | **City identity from `GET /city/me`** (public-safe: name, level, avatar).<br>• `?avatar=` and the demo bridge are ignored in API mode.<br>• Guests get a web sign-in link that returns to the same city URL.<br>• Re-checked on focus and on cross-tab auth events.<br>• `CityQueryProvider` moved inside `App` (static scene unaffected). | The city must use the authoritative session without receiving private data. | Yes |
| D76 | **Emailed tokens** (reset, verify):<br>• read once and removed from the address bar and history;<br>• verification requires a click, so link scanners can't consume tokens;<br>• recovery and resend messages are neutral and never claim delivery;<br>• `Referrer-Policy: strict-origin-when-cross-origin` (existing) keeps query strings out of cross-site referrers. | No token propagation; no account enumeration; honest copy. | Yes |
| D77 | **API-mode browser tests:**<br>• separate builds (`.next-api`, `dist-api`) and `playwright.api.config.ts`;<br>• mocked journeys use `page.route`, with no network;<br>• live journeys (`run-live-auth.mjs`) read credentials from the git-ignored verification file, scrub output and record no traces, screenshots or video;<br>• budget of 2 logins, no retries. | Covers the real build and proxy without risking credentials or the rate limit. | Yes |
| D78 | **Platform admin and account type are not in the `Session` payload,** so the frontend shows no platform-admin area and can't distinguish a candidate from an organisation account without memberships. Both land on the personal home. | Contract limitation; requested from the backend (STEP2_REPORT §Limitations). | Yes |

## Step 3A: job discovery (2026-11-29)

| # | Decision | Rationale | Reversible? |
|---|---|---|---|
| D79 | **Discovery pages branch by mode, using the same components.** API-mode views (`components/jobs/api-job-views.tsx`, `components/home/home-live.tsx`) reuse `JobCard`, `JobFilters`, `OrgLogo` and the existing cards; the landing page stays a server component, with only its dynamic sections on the client.<br>• Filtering, sorting and pagination are done by the backend: `GET /jobs` and `GET /orgs`, debounced at 300 ms, 12 per page. | No redesign; mock mode is untouched; no client-side filtering of partial data. | Yes |
| D80 | **Candidate discovery is user-scoped and API-only** (`createCandidateJobsService`): matches, a job's match and saved IDs are keyed by user id and guarded by the session epoch.<br>• Save/unsave call PUT or DELETE once, never retried, and the saved list is updated only from the server's answer.<br>• Saved jobs are resolved through the cached public job detail. | Isolation from Step 2; no optimistic state that could disagree with the server. | Yes |

## Step 3B.1: candidate application journey (2026-11-29)

| # | Decision | Rationale | Reversible? |
|---|---|---|---|
| D81 | **Application submissions are sent once and reconciled by reading.** `createCandidateApplicationsService().apply` calls `ensureReady()`, then one `POST` with an `Idempotency-Key`. A timeout, dropped connection, gateway 502/503/504 (`isUncertainWrite`) or 409 duplicate triggers a bounded scan of `GET /me/applications` for that job; the original error surfaces only if nothing is found. The key is kept for a manual retry after an uncertain outcome, and a ref blocks double clicks. | No duplicate applications; no false "failed" when the backend did apply. | Yes |
| D82 | **Candidates see only candidate-facing fields.** Interview notes and scorecards, and the short-lived CV download URL, are dropped by the adapters and never cached. | Least privilege in the browser cache. | Yes |

## Step 3B.2: candidate profile and CV (2026-11-29)

| # | Decision | Rationale | Reversible? |
|---|---|---|---|
| D83 | **One profile source for both modes.** `useProfileSource()` (`web/src/lib/profile-source.ts`) feeds the existing onboarding, profile and CV pages from the demo store or the backend; the mode is fixed at build time. API writes PATCH only changed, documented fields (`profilePatch`), are sent once, and are reconciled by refetching `GET /me/profile` (the PATCH answer carries only XP). Onboarding completion is confirmed by re-reading the session. | Same UI, no unrelated overwrites, server is authoritative. | Yes |
| D84 | **Effective CV limit 4 MiB by default** (`NEXT_PUBLIC_CV_UPLOAD_MAX_BYTES`, capped at 5 MB). PDF and DOCX only, checked by type and extension before upload. The signed download URL is fetched on click and never cached or stored. | Vercel's ~4.5 MB body limit plus multipart overhead; backend allows 5 MB. | Yes |
| D85 | **Interviewer notes and scorecards are stripped at the same-origin proxy** for `GET /me/interviews` (`RESPONSE_REDACTIONS` in `domain/src/api/proxy.ts`), not only in the adapter. Proposed backend fix: omit them from the candidate response. | The browser never receives employer-internal fields. | Yes |

## Step 4A: career development (2026-11-30)

| # | Decision | Rationale | Reversible? |
|---|---|---|---|
| D86 | **Progression is server-authoritative.** `createCareerService` exposes the documented career operations; API pages never score answers, award XP, or decide unlocks or claimability locally. Each write (`useCareerWrite`) is sent once, blocked while in flight, never retried, and followed by refetching the affected lists plus `progress` and `achievements`, including after conflicts. | No fabricated or duplicated rewards; the UI always shows the backend's state. | Yes |

## Step 4B: AI career centre and notifications (2026-11-30)

| # | Decision | Rationale | Reversible? |
|---|---|---|---|
| D87 | **Assistant output is untrusted text.** Replies are rendered as React text only (no HTML or Markdown rendering). A message is sent once, the draft is kept on failure, and the stored thread is re-read afterwards. 503 (no AI configured) is a normal "not available" state. Proposed applications are submitted only from a confirmation dialog, with an Idempotency-Key reused for a manual retry of that confirmation. | Safe rendering; no duplicate messages or applications; no fabricated replies. | Yes |
| D88 | **Notification links are allow-listed** in-app paths (`safeNotificationHref`: `/app`, `/org`, `/account`, `/companies`, `/opportunities`, `/social`, `/city`); anything else is shown without a link. The unread count is the backend's `total` for `unread=true`, refreshed on staleness and window focus, with no polling or real-time channel. | No open redirects; authoritative counts; no new infrastructure. | Yes |

## Step 5: organisation management (2026-11-30)

| # | Decision | Rationale | Reversible? |
|---|---|---|---|
| D89 | **One organisation source for both modes.** `useOrgSource()` (`web/src/lib/org-source.ts`) feeds the existing org pages and `OrgGate` from the demo store or the backend. In API mode the active organisation and roles come only from the Step 2 session (no second store). Workspace data is keyed by user and organisation, epoch-guarded, and discarded if its `organizationId` doesn't match the active one. Writes are once-only, never retried, and followed by a re-read; role and status changes and a 403 re-read the session. | Same UI, no cross-organisation leaks, the backend stays authoritative. | Yes |
| D90 | **Creation and invitations are confirmed through the session.** Organisation creation uses an Idempotency-Key and is confirmed only when the re-read session lists an org-admin membership. An uncertain outcome is reconciled by looking for a new membership. The workspace is entered by an explicit, backend-confirmed switch. Invitation tokens are read once into memory, removed from the URL, and never passed through redirects. Sign-in and sign-up happen on the invitation page. | No duplicate organisations, no token leakage, no frontend-granted access. | Yes |

## Step 6: recruitment (2026-11-30)

| # | Decision | Rationale | Reversible? |
|---|---|---|---|
| D91 | **One recruitment source for both modes.** `useRecruitmentSource()` feeds the existing recruitment pages and components from the demo store or the backend, scoped to the session's active organisation and keyed by user and organisation. In API mode:<br>• vacancies and applications are read completely (100 per page, up to 20 pages) and flagged when partial, so totals never come from partial data;<br>• the pipeline offers only the backend's permitted transitions, confirms reject, offer and hire, and moves a card only after the backend answers;<br>• writes are once-only per action, never retried, and followed by a re-read (vacancy creation uses an Idempotency-Key);<br>• applicant CV links are fetched on click only. | Backend-authoritative recruitment with no duplicated or speculative state. | Yes |

## Step 7: human resources (2026-11-30)

| # | Decision | Rationale | Reversible? |
|---|---|---|---|
| D92 | **HR uses focused, build-time mode-split hooks** (`web/src/lib/hr-source.ts`): `useHrEmployees`, `useHrEmployee`, `useHrLeave`, `useHrAttendance`, `useHrReviews`, `useHrPolicies`, `useMyEmployment`, `useHrOps` and others. Each page fetches only what it shows. Mock pages never touch API providers or services, and API pages never fall back to demo data.<br>In API mode:<br>• queries are keyed by user and organisation, and records from another organisation are discarded;<br>• lists used for totals are read completely and flagged when partial;<br>• writes are once-only, never retried, and followed by a re-read; employee creation uses an Idempotency-Key;<br>• leave balances and approval rules are the backend's, and nothing is computed locally;<br>• self-service resolves the employee through `GET /me/employee`, never by name or email;<br>• document links are fetched on click only. | Least data per page, correct isolation, and safe mock and API coexistence. | Yes |

## Step 8: payroll and compensation (2026-11-30)

| # | Decision | Rationale | Reversible? |
|---|---|---|---|
| D93 | **Payroll is backend-calculated and preview-only.** API pages show only backend figures: compensation, preview totals, payslips and report rows. The browser never calculates pay, tax or totals. The one exception is summing the backend's own report rows across periods, done with exact whole-naira integer arithmetic (`sumWhole`), and it shows "—" if any amount isn't whole.<br>• Money is whole NGN (integers) per the contract and is formatted in the record's currency; other currencies are labelled, never converted or mixed.<br>• Previews are created only after confirmation, with an Idempotency-Key. An uncertain outcome is reconciled by re-reading that period's previews before any retry, and the key is kept.<br>• Approval is "approved preview"; nothing is described as paid.<br>• Employees reach payslips only through `GET /me/employee` references and the backend-authorised payslip endpoint. | Financial accuracy, no implied payments, no duplicate runs, least exposure. | Yes |

## Step 9: engagement and workforce analytics (2026-11-30)

| # | Decision | Rationale | Reversible? |
|---|---|---|---|
| D94 | **Engagement and analytics show only backend aggregates and participation state.**<br>• Survey results keep only aggregate fields (the adapter drops anything per respondent). Feedback never carries an author for anonymous items.<br>• Analytics show the backend's metrics. `payroll-*` series need `payroll.view` even when the backend includes them for `analytics.view`.<br>• No scores, sentiment or trends are derived in the browser. Writes are once-only and never retried. A duplicate or uncertain survey answer is reconciled through `respondedByMe`.<br>• The shared `toCsv` now also neutralises tab and carriage-return formula prefixes, keeps real numbers (including negatives) numeric, and escapes `\r` and headers. | Confidentiality, accurate metrics, safe exports. | Yes |

## Step 10: social, messaging, privacy and account controls (2026-11-30)

| # | Decision | Rationale | Reversible? |
|---|---|---|---|
| D95 | **Social API pages are mode-split and use focused TanStack Query hooks.** Public events and communities use public/optional viewer keys; people, connections, invitations and messages are user-scoped and guarded by the session epoch. API failures never fall back to fixtures. | Prevents personalised responses and private conversations crossing accounts while preserving mock demonstrations. | Yes |
| D96 | **Messaging is REST-only and sends exactly once per user submission.** An idempotency key is kept for the pending draft until the backend confirms success, so an explicit retry can reuse it; drafts remain in the form after failure. | The contract provides no realtime or delivery channel and duplicate sends are unsafe. | Yes |
| D97 | **Account export and deletion call the backend operations directly.** Export contents and links are never assembled or stored in the browser. Deletion requires password confirmation, clears local private state after success, and is never automatically retried. | Backend-authoritative privacy and destructive-operation safety. | Yes |
| D98 | **Platform moderation stays unavailable.** No reliable platform-admin flag exists in the session contract, so ordinary organisation members are never granted moderation access. Safety reports remain usable and do not claim a review outcome. | Avoids privilege escalation and false moderation status. | Yes |

## Step 11 closeout: city API integration (2026-12-01)

| # | Decision | Rationale | Reversible? |
|---|---|---|---|
| D99 | **Step 11 keeps public, mock and API city data separate.** API city-world/HQ/games/identity reads use public or public-safe sessions only; mock bridge and fixtures never enter API components. Vite/Vitest deduplicate `three`, `@react-three/fiber` and `@react-three/drei`, while existing compatible versions remain unchanged. | Workspace resolution showed one installed Three.js `0.170.0` version; R3F `9.8.2` and Drei `10.7.9` resolve peers to it. The warning risk is test/tooling only unless reproduced at runtime; no dependency upgrade was needed. | Yes |
| D100 | **City private navigation dispatches only to existing web workflows.** The 3D and directory UIs expose notifications, messages and account links only for an established mock bridge or API session. API guests receive sign-in rather than private links. Existing web routes remain authoritative for account and message permissions. | Reuses the approved web surfaces and prevents city/private state duplication. | Yes |

## Step 12 security closeout (2026-12-01)

| # | Decision | Rationale | Reversible? |
|---|---|---|---|
| D101 | **Cross-tab authentication events enter an explicit revalidation state before private rendering or cache reuse.** Web and city advance the session epoch, cancel session/user/org queries, remove private caches, sequence-mark the latest event and revalidate with the backend before restoring identity or private routes. Network failures remain unavailable/error states, not confirmed sign-out or stale authentication. | Removes the cross-account stale-session exposure without introducing browser credential storage or a competing auth architecture. Standalone city origins retain the documented no-BroadcastChannel limitation and revalidate directly. | Yes |
