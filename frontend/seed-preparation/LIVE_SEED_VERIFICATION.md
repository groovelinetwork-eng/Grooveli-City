# Step 0B: live seed and backend API verification

**Status:** the verification is complete, pending review. The public and authenticated phases were both run on 2026-11-28 against `https://grooveli-city.onrender.com/api/v1`. Every request was a read, apart from test-account login and logout. Nothing was written, no SQL was run, and nothing was changed.

**Summary:**
- **Which seed ran.** The live database holds the backend team's own seed (`backend/api/src/seed/seed.ts`), not the approved `seed.sql`.
- **The API itself is sound.** Contract, health, authentication, sessions, role permissions, organisation isolation, plan gating and line-manager scoping all behave correctly.
- **Public data matches the approved baseline.** Organisations, vacancies, events, communities, posts and city HQs agree.
- **The authenticated data has confirmed differences.** One false attribution, two privacy and visibility leaks, duplicate person accounts, and recruitment records lost through "keep first" duplicate handling. All 8 test logins also share one password on the public deployment.

Detailed evidence:
- `live-verification-results.json`: sanitised; no credentials, cookies or tokens.
- `SEED_RECONCILIATION.md`: the two seeds compared.
- `BACKEND_CORRECTION_REQUESTS.md`: the actions for the backend team.

## 1. Backend status

| Item | Result |
|---|---|
| API URL | `https://grooveli-city.onrender.com/api/v1` |
| Verified | Public phase 10:34–10:40 UTC (re-checked at about 11:05, unchanged); authenticated phase 11:00 UTC |
| Health / database | `GET /health` → `ok` (version 0.1.0); `GET /health/ready` → `database: ok` |
| OpenAPI | `GET /api/docs/openapi.json` → 205 operations, **identical** to `backend/api/openapi/openapi.json` |
| Envelope | `{ success, data, message }`, and `{ success: false, message, error: { code, requestId } }` on errors, everywhere. `/games` is bare by design. |
| Response schemas | 11 public endpoints validated against OpenAPI, all valid; the session payload is valid for all 8 accounts |
| Response times | Public reads: median 0.56–0.61 s, 90th percentile about 1.2 s. Authenticated run (120 requests, paced): median 1.06 s, 90th percentile 1.53 s, max 2.63 s. Logins 0.9–1.6 s (Argon2). |
| Cold start | The first request of the day took **56.9 s** (Render free tier). The later runs started warm (1.2–1.4 s). |

## 2. Authentication results (8 accounts)

Each account had its own isolated cookie session. Each signed in once, with no retries, read its data and signed out.

| Account | Email | User ID | Memberships (live) | Roles as intended | Active org | Onboarded / verified | `/city/me` | Logout |
|---|---|---|---|---|---|---|---|---|
| Candidate | `tolu@grooveli.example` ¹ | `user-candidate` | – | ✓ | null | ✓ / ✓ | Tolu Adebayo, level 1 | ✓ ² |
| Org admin | `ifeoma@kestrel.example` | `user-org-admin` | kestrel-systems [org-admin]; amberline-health [org-admin] | ✓ | **null** | ✓ / ✓ | Ifeoma Nwosu | ✓ |
| HR manager | `daniel@kestrel.example` | `user-hr-manager` | kestrel-systems [hr-manager] | ✓ | **null** | ✓ / ✓ | Daniel Mensah | ✓ |
| Recruiter | `zainab@kestrel.example` | `user-recruiter` | kestrel-systems [recruiter] | ✓ | **null** | ✓ / ✓ | Zainab Bello | ✓ |
| Payroll officer | `chidi@kestrel.example` | `user-payroll-officer` | kestrel-systems [payroll-officer] | ✓ | **null** | ✓ / ✓ | Chidi Okeke | ✓ |
| Employee + manager | `kofi@kestrel.example` | `user-employee` | kestrel-systems [employee, manager], employee `emp-kestrel-01` | ✓ | **null** | ✓ / ✓ | Kofi Asante | ✓ |
| HR + recruiter | `grace@amberline.example` | `user-amberline-hr` | amberline-health [hr-manager, recruiter] | ✓ | **null** | ✓ / ✓ | Grace Ayodele | ✓ |
| Platform admin | `admin@grooveli.example` ¹ | `user-platform-admin` | – (platform access confirmed via `/platform/reports`) | ✓ | null | ✓ / ✓ | Grooveli Platform Admin | ✓ |

¹ The backend seed's email. The approved package used `tolu.adebayo@candidate.example` and `platform-admin@grooveli.example`.
² Logout returns `200` and clears the cookie, and the old session is then rejected with `401`. This held for all 8 accounts.

**Findings:**
- **Live roles.** They match the intended test-account roles exactly; no account has more or fewer roles than designed.
- **Active organisation.** `activeOrganizationId` is **null** for every member: the seed doesn't set it, and login doesn't default it (BCR-08).
- **Shared password.** All 8 accounts share one password (BCR-07).

## 3. Expected versus observed data

### 3.1 Public (no sign-in)

| Entity | Expected (approved) | Observed | Endpoint | Status | Notes |
|---|--:|--:|---|---|---|
| Organisations | 9 | 9 | `GET /orgs`, `/orgs/{id}` ×9 | **PASS** | 15 fields compared per organisation; vacancy counts per profile match |
| Vacancies | 32 | 32 | `GET /jobs` | **PASS** | 16 fields compared per vacancy. All dates +18 days (anchor 2026-11-27); none closed; the earliest closes 2026-12-13. |
| Events | 8 | 8 | `GET /social/events` | **PASS** | +18 days. The count falls as events end; the last ends 2026-12-09. |
| Communities / posts | 6 / 6 | 6 / 6 | `GET /social/communities…` | **PASS** | IDs, text and display authors match |
| Community members | 6 | 8 | `GET /social/communities/{id}` | **FAIL** | Backend seed: `author-*` accounts, and the candidate pre-joined to 2 communities |
| City world | 9 HQs / 32 / 8 | 9 / 32 / 8 | `GET /city/world` | **PASS** | Job counts per district match |
| City HQs | 9 | 9 | `GET /city/hq/{id}` ×9 | **PASS** | Vacancies, departments, directory and public announcements match; payloads public-safe |
| Games | 5 coming-soon | 5 | `GET /games` | **PASS** | – |
| Markets | Snapshot | 503 | `GET /city/markets` | **NOT VERIFIED** | Provider not configured (BCR-12) |

### 3.2 Authenticated

| Entity | Approved | Backend seed (predicted) | Observed | Endpoint (role) | Status | Classification |
|---|--:|--:|--:|---|---|---|
| Candidate profile | Tolu, 5 skills, employers | Same | Same | `/me/profile` (candidate) | PASS | Approved baseline match |
| Candidate privacy | connections | defaults | everyone / everyone | `/me/privacy` | FAIL | Backend seed difference |
| Saved jobs / notifications / connections / invitations | 1 / 1 / 1 / 1 | 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 | `/me/*` | FAIL | Backend seed difference (accepted) |
| Candidate applications / interviews | 0 / 0 | 0 / 0 | 0 / 0 | `/me/applications`, `/me/interviews` | PASS | Approved baseline match |
| Job matches | Ranked | Ranked | 32 | `/me/job-matches` | PASS | – |
| Social people (candidate view) | 8 | 48 | **48** | `/social/people` | FAIL | Permission or visibility (BCR-03, BCR-04) |
| Kestrel workspace | enterprise; 3 locations / 5 departments / 4 policies / 1 invitation | Same | Same | `/orgs/kestrel-systems/workspace` (org admin) | PASS | – |
| Kestrel members | 11 | 5 | **5** | `/orgs/kestrel-systems/members` | FAIL | Backend seed difference (still least privilege) |
| Amberline members | 2 | 2 | 2 | `/orgs/amberline-health/members` | PASS | – |
| Subscriptions | enterprise (5 modules) / starter (2) | Same | Same | `/orgs/{id}/subscription` | PASS | – |
| Kestrel employees | 28 | 28 | 28 | `/orgs/kestrel-systems/hr/employees` (HR) | PASS | `emp-kestrel-01` = Kofi Asante |
| Leave / attendance | 10 / 405 | Same | 10 / 405 | HR endpoints | PASS | – |
| Reviews | 27, none naming "Thabo Abubakar" | 27, 5 naming him | 27, **5** | `/hr/reviews` | PARTIAL | Backend seed difference (BCR-06) |
| Policies (acknowledgements) | 4 (0) | 4 (0) | 4 (0) | `/hr/policies` | PASS | Approved baseline match |
| Kofi self-service | `emp-kestrel-01`, Kofi Asante, `kofi@kestrel.example` | Same | Same | `/me/employee?orgId=kestrel-systems` (employee) | PASS | – |
| Kestrel vacancies (any status) | 9 | 9 | 9 | `/recruitment/vacancies` (recruiter) | PASS | – |
| Kestrel applications | 43 | 43 | 43 | `/recruitment/applications` | PARTIAL | Same count; 4 different canonical records (BCR-05) |
| Kestrel interviews | 8 | 7 | **7** | `/recruitment/interviews` | FAIL | `int-seed-2` missing (BCR-05) |
| Shortlist `sl-backend` | 2 applications | 1 | **1** | `/recruitment/shortlists` | FAIL | BCR-05 |
| Kestrel assessments | 2 | 2 | 2 | `/recruitment/assessments` | PASS | `asm-nurse` belongs to Amberline |
| Talent search | 41 | 49 | **49** | `/recruitment/talent` | FAIL | Permission or visibility (BCR-02) |
| Compensation / components / structures / previews | 28 / 5 / 4 / 0 | Same | Same | payroll endpoints (payroll officer) | PASS | Component IDs use the `-kestrel-systems` suffix (accepted) |
| Announcements / recognition | 3 / 6 (0 reactions) | Same | Same | engagement (HR) | PASS | Display authors correct; the underlying user IDs aren't exposed (BCR-11) |
| Surveys | 2 with results (39 responses) | 2, no responses | 2, `results: null` | `/engagement/surveys` | PARTIAL | Backend seed difference (BCR-09) |
| Feedback | 2 (no `fb-k-2`) | 3, `fb-k-2` by Kofi | **3, `fb-k-2` author "Kofi Asante"** | `/engagement/feedback` | FAIL | **Confirmed live data inconsistency** (BCR-01) |
| Activities / RSVPs | 3 / 13 | 3 / 0 | 3 / 0 | `/engagement/activities` | PARTIAL | Backend seed difference (accepted) |
| Initiatives | 4 | 4 | 4 | `/engagement/initiatives` | PASS | – |
| Amberline employees / vacancies / applications | 14 / 4 / 17 | Same | 14 / 4 / 17 | Amberline HR + recruiter | PASS | – |
| Platform reports | 0 | 0 | 0 | `/platform/reports` (platform admin) | PASS | – |

## 4. Confirmed seed discrepancies

| # | Discrepancy | Live evidence | Classification | Request |
|--:|---|---|---|---|
| 1 | `fb-k-2` seeded with an invented author, Kofi Asante | Feedback list shows `fb-k-2`, non-anonymous, author "Kofi Asante" | Confirmed live data inconsistency | BCR-01 |
| 2 | Social-only profiles in employer talent search | 49 results, including `soc-1…8` | Permission or visibility difference | BCR-02 |
| 3 | Talent profiles in Social → People | 48 results, including `talent-01…40` | Permission or visibility difference | BCR-03 |
| 4 | Kofi and Grace each have a login account and a separate social account | Session `user-employee` / `user-amberline-hr`; people directory `soc-2` / `soc-3` with the same names | Confirmed live data inconsistency | BCR-04 |
| 5 | Keep-first duplicate handling; `int-seed-2` and one shortlist entry lost | The live application set equals the keep-first set; 7 interviews; `sl-backend` = `app-seed-2` only | Backend seed difference | BCR-05 |
| 6 | Five reviews name "Thabo Abubakar" | `rev-emp-kestrel-06/-11/-16/-21/-26` | Backend seed difference | BCR-06 |
| 7 | `activeOrganizationId` null after login | All 6 member sessions | Backend seed difference, affects the frontend | BCR-08 |
| 8 | No survey responses | `results: null` on both surveys | Backend seed difference | BCR-09 |
| 9 | Candidate demo state missing; candidate pre-joined to 2 communities | `/me/*` empty; `joinedByMe: true` | Backend seed difference (accepted) | BCR-10 |
| 10 | Kestrel has 5 members, not 11; no RSVPs | Members list; activities | Backend seed difference (accepted) | – |
| 11 | All 8 logins share one password | Local yes/no check | Security | BCR-07 |

## 5. Predictions that were disproved or are unverifiable

**Disproved, or confirmed fine:**
- **No duplicate applications remain:** 60, one per candidate per vacancy.
- **Kofi's link to `emp-kestrel-01` is correct** in the session, self-service and HR views.
- **No fabricated policy acknowledgements or reactions:** 0 and 0.
- **Least privilege holds:** no account has more roles than intended, and the only employee-linked account is Kofi's.
- **The approved package's 3 assessments are correct.** The third belongs to Amberline, so Kestrel's 2 is right. My earlier report said 3 for Kestrel, which was my error.

**Not verifiable through the API:**
- **The `author-*` accounts.** The posts API doesn't expose author IDs, though community member totals support their existence.
- **Recognition `fromUserId` and announcement `authorId`.** They aren't exposed; the display names are correct.
- **The platform admin's `accountType`, and leave `decidedAt`.**

## 6. City identity and HQs

- **`/city/me` signed in:** for all 8 accounts it returns the session's display name, level 1 (XP 0) and an avatar. Signed out, it returns `data: null`.
- **HQ data.** All 9 HQs match the 9 HQ buildings in `frontend/domain/src/fixtures/city.ts` by organisation ID, and every district is valid and equals its building's district. Each HQ references its own organisation, with no broken references.
- **Sufficient for the current 3D city:** every HQ building has an organisation, and there are 32 vacancies across 8 districts and 8 upcoming events.
- **Role-specific city data.** The city endpoints are the same for every role (public projections plus `/city/me`); no role-specific differences were found.
- **Duplicate people.** The `soc-2`/`soc-3` duplicates (BCR-04) will matter once presence and social features use the API.

## 7. Career content

`db:content` has been loaded:

| Content | Live | Notes |
|---|--:|---|
| Challenges | 8 | No answers or explanations exposed |
| Courses | 5 | – |
| Assessment questions | 3 | – |
| Achievements | 6 | `ach-profile` unlocked by its rule, because the profile is complete |
| Missions | 2 of 4 | The API shows only missions for the candidate's orientation ("employee"): `mission-first-job` and `mission-upskill`. The other two are for freelancer and student orientations. |
| Progress | – | XP 0, no events |

## 8. Role and permission verification

All **14 restriction checks** in the checklist pass, plus **8 additional isolation and scope checks**. Every refusal returned the documented code with no data in the body.

| Check | Result |
|---|---|
| Signed-out access to protected resources | `401 UNAUTHENTICATED` (`/me/profile`, workspace, career) |
| Candidate → Kestrel workspace, talent, employees | `404 NOT_FOUND` ×3 (not a member) |
| Employee + manager → members, payroll, another employee's record, analytics | `403 FORBIDDEN` ×4 |
| Employee + manager → leave and reviews | Only their own and their 5 direct reports' (2 leave requests, 6 reviews) |
| Employee + manager → directory | 28 records; other people's documents, tasks and emergency contacts withheld |
| Employee + manager → recruitment vacancies | `200` (manager role grants `recruitment.view`, as designed) |
| Recruiter → payroll, employee record | `403` ×2 |
| Payroll officer → recruitment | `403` |
| HR manager → members | `403` (org-admin only) |
| HR manager → payroll compensation | `200` (`hr-manager` has `payroll.view` in the backend matrix, as designed) |
| Org admin → Amberline payroll, engagement | `403 MODULE_NOT_IN_PLAN` ×2 (starter plan) |
| Org admin → platform reports | `403`; platform admin → `200` (0 reports) |
| Cross-organisation | Grace → Kestrel employees and applications `404`; Kofi → Amberline employees `404`; platform admin → Kestrel workspace `404` |
| Information disclosure | Talent search has no personality, gender, photo or email; Social people has only id, name, headline, district, avatar and interests; HQ payloads are public-safe |

**No authorisation defect found.** Visibility problems BCR-02 and BCR-03 come from seed data values, not from the API's rules.

## 9. API checklist results (87 requests)

| Status | Count | Notes |
|---|--:|---|
| PASS | 60 | Includes 2 rows whose checklist expectation I corrected: missions are filtered by orientation, and `ach-profile` unlocks from the complete profile |
| PARTIAL | 12 | 8 sessions (active organisation null; 2 email differences), reviews, applications, surveys, activities |
| FAIL | 11 | Privacy, saved jobs, notifications, connections, invitations, social people, Kestrel members, interviews, shortlist, talent search, feedback |
| SKIPPED | 4 | #24, #25: organisation switches (they write `activeOrganizationId`). #26, #27: deliberate failed logins (they write the lockout counter). Not authorised. |
| BLOCKED | 0 | – |

All 11 failures are seed-data differences or visibility issues, not API defects. Per-request detail:

| # | Sec | As | Request | Status | Observed | Classification |
|--:|---|---|---|---|---|---|
| 1 | A | anyone | `GET /health` | PASS | status ok | Approved baseline match |
| 2 | A | anyone | `GET /health/ready` | PASS | database ok | Approved baseline match |
| 3 | A | anyone | `GET /orgs` | PASS | total 9 | Approved baseline match |
| 4 | A | anyone | `GET /orgs/kestrel-systems` | PASS | name and 9 vacancies match | Approved baseline match |
| 5 | A | anyone | `GET /jobs` | PASS | total 32 | Approved baseline match |
| 6 | A | anyone | `GET /jobs?organizationId=kestrel-systems` | PASS | total 9 | Approved baseline match |
| 7 | A | anyone | `GET /jobs/job-k-backend` | PASS | 200 | Approved baseline match |
| 8 | A | anyone | `GET /city/world` | PASS | hqs 9, jobCounts sum 32, events 8 | Approved baseline match |
| 9 | A | anyone | `GET /city/hq/kestrel-systems` | PASS | {"vacancies":9,"departments":5,"directory":17,"announcements":1} | Approved baseline match |
| 10 | A | anyone | `GET /city/hq/amberline-health` | PASS | {"vacancies":4,"departments":2,"directory":13,"announcements":1} | Approved baseline match |
| 11 | A | anyone | `GET /city/hq/saffron-salt` | PASS | {"vacancies":3,"departments":0,"directory":0,"announcements":0} | Approved baseline match |
| 12 | A | anyone | `GET /social/events` | PASS | total 8 | Approved baseline match |
| 13 | A | anyone | `GET /social/communities` | PASS | total 6 | Approved baseline match |
| 14 | A | anyone | `GET /social/communities/com-builders/posts` | PASS | 2 posts, ids and text match | Approved baseline match |
| 15 | A | anyone | `GET /games` | PASS | 5 games coming-soon | Approved baseline match |
| 16 | B | Platform administrator | `GET /auth/session` | PARTIAL | user-platform-admin; []; active null; onboarding true; verified true — email admin@grooveli.example (approved package: platform-admin@grooveli.example) | Backend seed implementation difference |
| 17 | B | Candidate | `GET /auth/session` | PARTIAL | user-candidate; []; active null; onboarding true; verified true — email tolu@grooveli.example (approved package: tolu.adebayo@candidate.example) | Backend seed implementation difference |
| 18 | B | Organisation admin | `GET /auth/session` | PARTIAL | user-org-admin; [{"organizationId":"kestrel-systems","roles":["org-admin"]},{"organizationId":"amberline-health","roles":["org-admin"]}]; active null; onboardin — activeOrganizationId null (approved kestrel-systems) | Backend seed implementation difference |
| 19 | B | HR manager | `GET /auth/session` | PARTIAL | user-hr-manager; [{"organizationId":"kestrel-systems","roles":["hr-manager"]}]; active null; onboarding true; verified true — activeOrganizationId null (approved kestrel-systems) | Backend seed implementation difference |
| 20 | B | Recruiter | `GET /auth/session` | PARTIAL | user-recruiter; [{"organizationId":"kestrel-systems","roles":["recruiter"]}]; active null; onboarding true; verified true — activeOrganizationId null (approved kestrel-systems) | Backend seed implementation difference |
| 21 | B | Payroll officer | `GET /auth/session` | PARTIAL | user-payroll-officer; [{"organizationId":"kestrel-systems","roles":["payroll-officer"]}]; active null; onboarding true; verified true — activeOrganizationId null (approved kestrel-systems) | Backend seed implementation difference |
| 22 | B | HR manager + recruiter | `GET /auth/session` | PARTIAL | user-amberline-hr; [{"organizationId":"amberline-health","roles":["hr-manager","recruiter"]}]; active null; onboarding true; verified true — activeOrganizationId null (approved amberline-health) | Backend seed implementation difference |
| 23 | B | Employee + line manager | `GET /auth/session` | PARTIAL | user-employee; [{"organizationId":"kestrel-systems","roles":["employee","manager"],"employeeId":"emp-kestrel-01"}]; active null; onboarding true; verified true — activeOrganizationId null (approved kestrel-systems) | Backend seed implementation difference |
| 24 | B | Organisation admin | `PUT /auth/session/active-organization` | SKIPPED | Switching organisation persists on the user record; needs separate authorisation | Not executed (unauthorised write) |
| 25 | B | HR manager | `PUT /auth/session/active-organization` | SKIPPED | Switching organisation persists on the user record; needs separate authorisation | Not executed (unauthorised write) |
| 26 | B | a non-test seeded account, e.g. talent-01@talent.example | `POST /auth/login` | SKIPPED | A deliberately failed login writes to the account (lockout counter); needs separate authorisation | Not executed (unauthorised write) |
| 27 | B | Candidate | `POST /auth/login` | SKIPPED | A deliberately failed login writes to the account (lockout counter); needs separate authorisation | Not executed (unauthorised write) |
| 28 | C | Candidate | `GET /me/profile` | PASS | Tolu Adebayo, 5 skills, visibility employers | Approved baseline match |
| 29 | C | Candidate | `GET /me/privacy` | FAIL | presence everyone, invitations everyone (approved: connections, connections; mock privacy not seeded) | Backend seed implementation difference |
| 30 | C | Candidate | `GET /me/saved-jobs` | FAIL | [] (approved [job-m-hrops]) | Backend seed implementation difference |
| 31 | C | Candidate | `GET /me/applications` | PASS | 0 | Approved baseline match |
| 32 | C | Candidate | `GET /me/notifications` | FAIL | 0 (approved 1) | Backend seed implementation difference |
| 33 | C | Candidate | `GET /me/connections` | FAIL | 0 (approved 1) | Backend seed implementation difference |
| 34 | C | Candidate | `GET /me/invitations` | FAIL | 0 (approved 1) | Backend seed implementation difference |
| 35 | C | Candidate | `GET /social/people` | FAIL | 48 (approved 8) — talent profiles are discoverable and social profiles public in the backend seed; Kofi and Grace also appear as separate soc-2 / soc-3 accoun | Permission or visibility difference |
| 36 | C | Candidate | `GET /me/job-matches` | PASS | 32 ranked open vacancies | Approved baseline match |
| 37 | D | Organisation admin | `GET /orgs/kestrel-systems/workspace` | PASS | enterprise, 3 locations, 5 departments, 4 policies, 1 pending invitation (members 5) | Approved baseline match |
| 38 | D | Organisation admin | `GET /orgs/kestrel-systems/members` | FAIL | 5 (approved 11) — backend seed: the 4 mock members + Kofi; no accounts for the 6 recognition senders | Backend seed implementation difference |
| 39 | D | Organisation admin | `GET /orgs/amberline-health/members` | PASS | 2 | Approved baseline match |
| 40 | D | Organisation admin | `GET /orgs/amberline-health/subscription` | PASS | starter: recruitment, hr | Approved baseline match |
| 41 | D | Organisation admin | `GET /orgs/kestrel-systems/structure` | PASS | 5 departments, 3 locations, 28 employees | Approved baseline match |
| 42 | E | HR manager | `GET /orgs/kestrel-systems/hr/employees` | PASS | 28 full records; emp-kestrel-01 = Kofi Asante (kofi@kestrel.example) | Approved baseline match |
| 43 | E | HR manager | `GET /orgs/kestrel-systems/hr/leave` | PASS | 10 | Approved baseline match |
| 44 | E | HR manager | `GET /orgs/kestrel-systems/hr/reviews` | PARTIAL | 27 reviews; 5 name the generated "Thabo Abubakar" as reviewer | Backend seed implementation difference |
| 45 | E | HR manager | `GET /orgs/kestrel-systems/hr/policies` | PASS | 4 policies, 0 acknowledgements each | Approved baseline match |
| 46 | E | HR manager | `GET /orgs/kestrel-systems/hr/attendance` | PASS | 405 | Approved baseline match |
| 47 | E | Employee + line manager | `GET /me/employee?orgId=kestrel-systems` | PASS | emp-kestrel-01, Kofi Asante, kofi@kestrel.example, Engineering Manager | Approved baseline match |
| 48 | E | Employee + line manager | `GET /orgs/kestrel-systems/hr/employees` | PASS | 28; other records limited (no documents, tasks or emergency contact) | Approved baseline match |
| 49 | E | Employee + line manager | `GET /orgs/kestrel-systems/hr/leave` | PASS | 2: leave-emp-kestrel-01, leave-emp-kestrel-06 (own + direct reports only) | Approved baseline match |
| 50 | F | Recruiter | `GET /orgs/kestrel-systems/recruitment/vacancies` | PASS | 9 | Approved baseline match |
| 51 | F | Recruiter | `GET /orgs/kestrel-systems/recruitment/applications` | PARTIAL | 43 (count matches); different canonical records for duplicates: app-seed-1, app-seed-13, app-seed-47, app-seed-46 | Backend seed implementation difference |
| 52 | F | Recruiter | `GET /orgs/kestrel-systems/recruitment/interviews` | FAIL | 7; missing int-seed-2 | Backend seed implementation difference |
| 53 | F | Recruiter | `GET /orgs/kestrel-systems/recruitment/shortlists` | FAIL | sl-backend: app-seed-2 (approved app-seed-2, app-seed-6) | Backend seed implementation difference |
| 54 | F | Recruiter | `GET /orgs/kestrel-systems/recruitment/assessments` | PASS | 2 | Approved baseline match |
| 55 | F | Recruiter | `GET /orgs/kestrel-systems/recruitment/talent` | FAIL | 49 (approved 41) — social-only profiles (visibility public in the backend seed) appear in employer talent search | Permission or visibility difference |
| 56 | G | Payroll officer | `GET /orgs/kestrel-systems/payroll/compensation` | PASS | 28 | Approved baseline match |
| 57 | G | Payroll officer | `GET /orgs/kestrel-systems/payroll/components` | PASS | 5 — ids use the "-kestrel-systems" suffix instead of "-k" | Approved baseline match |
| 58 | G | Payroll officer | `GET /orgs/kestrel-systems/payroll/structures` | PASS | 4 | Approved baseline match |
| 59 | G | Payroll officer | `GET /orgs/kestrel-systems/payroll/previews` | PASS | 0 previews | Approved baseline match |
| 60 | G | HR manager | `GET /orgs/kestrel-systems/engagement/announcements` | PASS | 3 — display authors correct; authorId is not exposed by the API | Approved baseline match |
| 61 | G | HR manager | `GET /orgs/kestrel-systems/engagement/recognition` | PASS | 6, 0 reactions each (sender display names correct; fromUserId not exposed) | Approved baseline match |
| 62 | G | HR manager | `GET /orgs/kestrel-systems/engagement/surveys` | PARTIAL | 2 surveys; results null for both (fewer than 5 responses: survey answers not seeded; approved has 17 and 22) | Backend seed implementation difference |
| 63 | G | HR manager | `GET /orgs/kestrel-systems/engagement/feedback` | FAIL | 3; fb-k-2 present, non-anonymous, author "Kofi Asante" (no author exists in the source data) | Confirmed live data inconsistency |
| 64 | G | HR manager | `GET /orgs/kestrel-systems/engagement/activities` | PARTIAL | 3 activities; 0 RSVPs (approved 13) | Backend seed implementation difference |
| 65 | G | HR manager | `GET /orgs/kestrel-systems/engagement/initiatives` | PASS | 4 | Approved baseline match |
| 66 | G | Organisation admin | `GET /orgs/kestrel-systems/analytics/workforce` | PASS | 200, 12 metrics | Approved baseline match |
| 67 | H | Candidate | `GET /career/missions` | PASS | 2 of 4 loaded missions (the API shows those for the candidate's orientation "employee") — checklist expectation "4" corrected: missions are filtered by orientation | Approved baseline match |
| 68 | H | Candidate | `GET /career/challenges` | PASS | 8, no answers or explanations exposed | Approved baseline match |
| 69 | H | Candidate | `GET /career/courses` | PASS | 5 | Approved baseline match |
| 70 | H | Candidate | `GET /career/assessment` | PASS | 3 | Approved baseline match |
| 71 | H | Candidate | `GET /me/achievements` | PASS | 6 achievements; unlocked: ach-profile — checklist expectation "none unlocked" corrected: ach-profile is a rule evaluated live, and the seeded candidate profile (either seed) is com | Approved baseline match |
| 72 | H | Candidate | `GET /me/progress` | PASS | xp 0, no events | Approved baseline match |
| 73 | I | not signed in | `GET /me/profile` | PASS | 401 UNAUTHENTICATED | Approved baseline match |
| 74 | I | Candidate | `GET /orgs/kestrel-systems/workspace` | PASS | 404 NOT_FOUND, no data returned | Approved baseline match |
| 75 | I | HR manager + recruiter | `GET /orgs/kestrel-systems/hr/employees` | PASS | 404 NOT_FOUND, no data returned | Approved baseline match |
| 76 | I | Employee + line manager | `GET /orgs/kestrel-systems/members` | PASS | 403 FORBIDDEN, no data returned | Approved baseline match |
| 77 | I | Employee + line manager | `GET /orgs/kestrel-systems/payroll/compensation` | PASS | 403 FORBIDDEN, no data returned | Approved baseline match |
| 78 | I | Employee + line manager | `GET /orgs/kestrel-systems/hr/employees/emp-kestrel-02` | PASS | 403 FORBIDDEN, no data returned | Approved baseline match |
| 79 | I | Employee + line manager | `GET /orgs/kestrel-systems/analytics/workforce` | PASS | 403 FORBIDDEN, no data returned | Approved baseline match |
| 80 | I | Recruiter | `GET /orgs/kestrel-systems/payroll/compensation` | PASS | 403 FORBIDDEN, no data returned | Approved baseline match |
| 81 | I | Recruiter | `GET /orgs/kestrel-systems/hr/employees/emp-kestrel-02` | PASS | 403 FORBIDDEN, no data returned | Approved baseline match |
| 82 | I | Payroll officer | `GET /orgs/kestrel-systems/recruitment/vacancies` | PASS | 403 FORBIDDEN, no data returned | Approved baseline match |
| 83 | I | HR manager | `GET /orgs/kestrel-systems/members` | PASS | 403 FORBIDDEN, no data returned | Approved baseline match |
| 84 | I | Organisation admin | `GET /orgs/amberline-health/payroll/compensation` | PASS | 403 MODULE_NOT_IN_PLAN, no data returned | Approved baseline match |
| 85 | I | Organisation admin | `GET /orgs/amberline-health/engagement/announcements` | PASS | 403 MODULE_NOT_IN_PLAN, no data returned | Approved baseline match |
| 86 | I | Organisation admin | `GET /platform/reports` | PASS | 403 FORBIDDEN, no data returned | Approved baseline match |
| 87 | I | Platform administrator | `GET /platform/reports` | PASS | 200, total 0 | Approved baseline match |

## 10. Security and privacy findings

1. **High: shared password.** All 8 seeded logins, including platform admin and a two-organisation org admin, share one password on a publicly reachable API (BCR-07).
2. **Medium: social-only profiles in employer talent search** (BCR-02).
3. **Medium: employer-only talent in the Social directory** (BCR-03).
4. **Medium: false attribution** of `fb-k-2` to a real persona (BCR-01).
5. **Observation, not a defect:** the employee-level directory returns colleagues' work email, start date, status and manager. This is `hr.directory.view` by design; private fields are withheld.
6. **Credential handling:** credentials were read from the git-ignored `.env.verification.local` and kept in memory only. Cookies were held per account in memory. The raw extract (`live-auth-raw.json`) is git-ignored and was checked for secrets before writing. No report contains credentials, cookies or tokens.

## 11. Remaining blocked or skipped checks

- **4 SKIPPED (#24–#27).** They need separate authorisation, because they write to user records.
- **NOT VERIFIED:**
  - the markets billboard (provider configuration);
  - the user IDs behind recognition and announcements;
  - the `author-*` accounts;
  - the platform admin's `accountType`.

## 12. Files

Everything below is in `frontend/seed-preparation/`.

| File | Status |
|---|---|
| `LIVE_SEED_VERIFICATION.md` (this report) | Updated |
| `live-verification-results.json` | Updated: public results plus the `authenticated` section and the evaluated checklist |
| `SEED_RECONCILIATION.md` | New |
| `BACKEND_CORRECTION_REQUESTS.md` | New |
| `scripts/verify-live.mjs` | Unchanged since the public run |
| `scripts/verify-live-auth.mjs` | New: `--collect` signs in and reads; the default evaluates offline |
| `scripts/lib/evaluate-auth.mjs` | New |
| `.env.verification.example` | New: template, no secrets |
| `.gitignore` | Updated: credentials, `*.local`, `live-auth-raw.json` |
| `.env.verification.local`, `live-auth-raw.json` | Local only and git-ignored |

## 13. Recommendation on Step 1 readiness

**Ready for Step 1 (Integration Foundation), with conditions.**

Step 1 builds the REST client, the `/api/v1` proxy, session handling and the data-hook layer. Everything it depends on is verified:
- the contract is identical to the repository;
- the envelopes are consistent;
- login, session and logout work;
- the permissions are correct.

Step 1 should handle two things found here:
- a null `activeOrganizationId` (default to the first membership);
- the cold start.

**Before the data-driven stages (3 onwards) and any demo:**
- the backend should fix BCR-01 to BCR-06, ideally by updating `db:seed` as in SEED_RECONCILIATION §3 and re-seeding;
- BCR-07 should be addressed before anyone outside the team has access.

The 4 skipped checks can then be authorised and run, together with a re-run of `verify-live-auth.mjs --collect` against the corrected data.
