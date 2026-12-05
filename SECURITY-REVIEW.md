# Security Review Summary

## Finding

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟠 HIGH | frontend/web/src/lib/auth/api-auth.tsx | 130 | Cross-tab sign-out or account-switch handling invalidates the session query without immediately gating private content or clearing private caches. Cached authenticated state can remain visible while the new session is revalidated, creating a cross-account/private-data exposure risk. | 9/10 |
| 2 | 🟠 HIGH | frontend/web/src/lib/auth/api-auth.tsx | 98 | Private-request 401 handling invalidates the session only, leaving authenticated/private UI visible until revalidation completes. | 9/10 |
| 3 | 🟠 MEDIUM | frontend/web/src/lib/auth/api-auth.tsx | 281 | Logout clears local session only after the backend request resolves, leaving private UI visible during an uncertain logout request. | 9/10 |

## Status

- Severity: HIGH
- Implementation status: Remediated in the frontend implementation with targeted verification.
- Recommended remediation: On cross-tab auth events, advance the session epoch, immediately clear session/user/org caches, set a revalidation/loading state, and only restore private rendering after backend session confirmation.
- Remediation: Web and city providers now gate on explicit revalidation, advance the session epoch, cancel session/user/org queries, clear private caches, and sequence-confirm late responses. Private 401 and logout initiation now use the same immediate gate/cleanup behavior.
- Verification: Web auth test file passed 35 tests; city auth identity test file passed 5 tests.
- Browser and live verification remain deferred to the owner.
- Final targeted browser rerun: cross-tab sign-out, logout/history and city company navigation passed 3/3.

### Two-phase logout closeout (2026-12-03)

- Logout is single-flight in the provider, so concurrent calls make one `POST /auth/logout`.
- `logout-begin` gates identity and clears private caches in every tab before the backend answers.
- Completion and failure events are matched by transition id. A newer confirmed sign-in makes earlier logout events obsolete, so user B is not signed out by user A's events.
- A missing completion recovers after a timeout, or immediately when the initiating tab leaves, to a local signed-out state.
- After a sign-out intent, focus refetches, 401 re-checks and late answers cannot restore identity.
- The city applies the same rules and keeps public exploration available.
- Newly executed: web auth tests 44 passed, city auth identity tests 8 passed, typecheck and ESLint clean, Playwright discovery 8 multi-tab tests listed.
- The multi-tab browser scenarios were not executed in this closeout. The earlier 3/3 browser rerun is historical.
