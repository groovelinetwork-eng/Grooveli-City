# Backend correction requests (Step 0B)

**For:** the backend team
**From:** frontend verification on 2026-11-28 (read-only: GET requests plus test-account login and logout)

The evidence is in `LIVE_SEED_VERIFICATION.md` and `live-verification-results.json`, and the seed comparison is in `SEED_RECONCILIATION.md`. No credentials, cookies or tokens appear anywhere.

**No authorisation defect was found.** All 14 role restrictions, organisation isolation, plan-module gating and line-manager scoping behaved correctly. The issues below are about **seed data** and **operational security**.

## A. Confirmed defects

### BCR-01: Feedback `fb-k-2` attributed to a person who never wrote it

| | |
|---|---|
| Severity | **Medium** (data integrity, false attribution) |
| Entity | `FeedbackItem` `fb-k-2` (Kestrel) |
| Endpoint | `GET /api/v1/orgs/kestrel-systems/engagement/feedback` (HR manager) |
| Expected | Not present. The source data has no author for this non-anonymous item, and the approved package excludes it. |
| Observed | Present: `{ id: "fb-k-2", anonymous: false, author: "Kofi Asante" }`. 3 items, where 2 are expected. |
| Cause | `seed.ts` sets `authorId: userIds.employee, authorName: 'Kofi Asante'` for every non-anonymous fixture item |
| Frontend impact | The feedback screens would show Kofi as the author of feedback he never gave |
| Correction | Delete `fb-k-2` from the database, and change `seed.ts` to skip non-anonymous fixture items without an author |
| Blocks integration? | No. It must be fixed before demo or UAT use. |

### BCR-02: Social-only people exposed in employer talent search

| | |
|---|---|
| Severity | **Medium** (privacy / visibility) |
| Entity | `CandidateProfile` of `soc-1` … `soc-8` |
| Endpoint | `GET /api/v1/orgs/kestrel-systems/recruitment/talent` (recruiter) |
| Expected | 41 results (40 talent plus the candidate). Social-only profiles are `private`. |
| Observed | `total = 49`, including all 8 `soc-*` profiles. The fields returned are safe: no personality, gender, photo or email. |
| Cause | `seed.ts` creates social profiles with `visibility: 'public'` |
| Frontend impact | Recruiters would see people who never offered themselves as candidates |
| Correction | Set `visibility = 'private'` for the `soc-*` profiles, both in the database and in `seed.ts` |
| Blocks integration? | No. Fix before demo or UAT use. |

### BCR-03: Employer-only talent listed in Social → People

| | |
|---|---|
| Severity | **Medium** (privacy / visibility) |
| Entity | `CandidateProfile.profileDiscoverable` of `talent-01` … `talent-40` |
| Endpoint | `GET /api/v1/social/people` (candidate) |
| Expected | 8 people (the social profiles) |
| Observed | `total = 48`, including all 40 `talent-*` profiles |
| Cause | `seed.ts` doesn't set `profileDiscoverable`, so the default `true` applies |
| Frontend impact | The People directory fills with talent-pool candidates who only made themselves visible to employers |
| Correction | Set `profileDiscoverable = false` for the talent profiles |
| Blocks integration? | No. Fix before demo or UAT use. |

### BCR-04: The same person exists as several accounts

| | |
|---|---|
| Severity | **Medium** (identity consistency) |
| Entity | Kofi Asante: `user-employee` (login) and `soc-2` (people directory). Grace Ayodele: `user-amberline-hr` and `soc-3`. Also, predicted from the code: `author-*` accounts for post authors (6). |
| Endpoints | `GET /api/v1/auth/session` (as Kofi → `user-employee`), `GET /api/v1/social/people` (lists `soc-2` "Kofi Asante" and `soc-3` "Grace Ayodele") |
| Expected | One account per person (approved package) |
| Observed | Two IDs per person are visible through the API |
| Frontend impact | In Social, a user connecting to "Kofi Asante" reaches `soc-2`, not the real Kofi login. Presence, messages and invitations would go to the wrong account. |
| Correction | Use one account per person: link the `soc-*` profiles to the logins, or sign the personas in as `soc-2`/`soc-3`. Reuse the social accounts for post authors instead of creating `author-*`. |
| Blocks integration? | No. It blocks correct Social testing. |

### BCR-05: Duplicate applications resolved by "keep first", which loses recruitment records

| | |
|---|---|
| Severity | **Medium** (recruitment data integrity) |
| Entity | 6 applications, interview `int-seed-2`, shortlist `sl-backend` |
| Endpoints | `GET /api/v1/orgs/kestrel-systems/recruitment/interviews`, `…/shortlists`, `…/applications` (recruiter) |
| Expected | 8 Kestrel interviews; `sl-backend` = `app-seed-2`, `app-seed-6`; canonical applications per DATA_MAPPING §5 |
| Observed | 7 interviews (`int-seed-2` missing); `sl-backend` = `app-seed-2` only. The live application set is exactly the keep-first selection: `app-seed-1/-13/-46/-47/-65/-66`, where `app-seed-6/-18/-51/-52/-70/-71` were expected. |
| Frontend impact | The candidate with an interview and a shortlist place (`talent-01`, Backend Engineer) shows as "submitted" with no interview. 5 more candidates show an earlier stage. |
| Correction | Apply the approved selection rule in `seed.ts` and re-seed the affected applications, interview and shortlist |
| Blocks integration? | No |

### BCR-06: Reviews still name the generated "Thabo Abubakar"

| | |
|---|---|
| Severity | **Low** |
| Entity | `PerformanceReview` `rev-emp-kestrel-06`, `-11`, `-16`, `-21`, `-26` |
| Endpoint | `GET /api/v1/orgs/kestrel-systems/hr/reviews` (HR manager) |
| Expected | Reviewer "Kofi Asante". `emp-kestrel-01`, the reports' manager, is Kofi. |
| Observed | Reviewer "Thabo Abubakar", a name that no longer belongs to anyone |
| Correction | Set `reviewerName = 'Kofi Asante'` (and `reviewerId = user-employee`) for these 5 reviews |
| Blocks integration? | No |

## B. Security and operations

### BCR-07: One shared password for all 8 seeded logins on a public deployment

| | |
|---|---|
| Severity | **High** (operational security) |
| Entity | The 8 seeded logins, including org admin (two organisations) and platform admin |
| Endpoint | `POST /api/v1/auth/login` on `https://grooveli-city.onrender.com` (publicly reachable) |
| Observed | All 8 accounts accept the same password (checked locally as a yes/no; no value recorded) |
| Risk | Anyone who learns one test password gets platform-admin and org-admin access to the public deployment |
| Correction | Give each account its own strong password, or at least the admin accounts. Rotate after sharing. Remove or disable these accounts before any real users or real data. |
| Blocks integration? | No |

## C. Optional improvements and decisions

| ID | Item | Evidence | Recommendation |
|---|---|---|---|
| BCR-08 | `activeOrganizationId` is null for every member after login | `GET /auth/session` → `activeOrganizationId: null` for all 6 members. `sessionView` returns the stored value, and the seed doesn't set it. | **Decision needed.** Either the seed sets it to the first membership, or login defaults it. The frontend can handle null either way (Step 1 will choose the first membership or prompt). Not blocking. |
| BCR-09 | Survey responses not seeded | Both Kestrel surveys return `results: null` (fewer than 5 responses) | Seed the 39 anonymous responses with answers rescaled 0–10 → 1–5, or accept that survey result screens start empty |
| BCR-10 | Candidate demo state not seeded | Privacy defaults; 0 saved jobs, notifications, connections and invitations | Optional: seed from the web mock state (approved package) for realistic candidate screens |
| BCR-11 | Attribution not observable in the API | Recognition `fromUserId` and announcement `authorId` are probably the org admin (code); display names are correct | Use the real accounts (see the reconciliation §3, item 6) |
| BCR-12 | `GET /city/markets` → `503 SERVICE_UNAVAILABLE` | "Market data is not configured" | Set `MARKETS_PROVIDER` if the billboard should show live rates |
| BCR-13 | Cold start of about 57 s on the free tier | First request of a session | Expected on this tier. The frontend will show a "waking up" state (Step 1). Consider an always-on instance for demos. |
| BCR-14 | Platform admin `accountType = candidate` (code) | – | Set it to `organization` so candidate-only flows don't apply to the admin |

## D. Accepted seed differences (no action needed)

- **Test-account emails** `tolu@grooveli.example` and `admin@grooveli.example`: the frontend checklist will use these.
- **User IDs.** `user-<role>`.
- **Payroll IDs.** Pay component and structure IDs use the `-kestrel-systems` suffix.
- **Memberships.** Kestrel has 5 members instead of the approved 11. Fewer accounts is still least privilege, and recognition attribution is covered by BCR-11.
- **No activity RSVPs.**
- **Candidate pre-joined to two communities.**
- **Lifecycle task ID scheme, and leave `decidedAt` set to the seed time.**
- **Date handling.** Anchored on 2026-11-27, with every vacancy and event shifted consistently.
