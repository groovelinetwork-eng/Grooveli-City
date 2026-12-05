# Seed reconciliation: approved package vs backend `db:seed`

This report compares:
- the **approved seed package** (`frontend/seed-preparation/`, 1,134 rows), which remains the data-integrity baseline;
- the **backend's own seed** (`backend/api/src/seed/seed.ts` plus its fixture snapshot `backend/api/prisma/seed/frontend-fixtures.json`, commit `2c9ff56`), which is the preferred long-term mechanism and the one that actually ran on the live database;
- the **database schema** (`backend/api/prisma/migrations`, 6 migrations);
- the **API contract** (`backend/api/openapi/openapi.json`, identical to the live document).

Neither seed was changed. The "Live" column comes from the read-only verification on 2026-11-28 (see `LIVE_SEED_VERIFICATION.md`):

| Live value | Meaning |
|---|---|
| **Confirmed** | Observed through the API |
| **Predicted** | Follows from the seed code, but the API doesn't expose it |
| **Agrees** | Both seeds produce the same result, and the live data shows it |

## 1. Mechanism

| | Approved package | Backend `db:seed` |
|---|---|---|
| Source data | Imports `frontend/domain` and `frontend/web` mock state directly at generation time | esbuild snapshot of `frontend/domain` (`seed:export`), committed as JSON. The web mock state (saved job, notification, connection, invitation, privacy) is not included. |
| Writes | Raw SQL: one transaction, `INSERT … ON CONFLICT DO NOTHING` | Prisma upserts, one statement at a time (not one transaction). Re-runs **update** existing rows. |
| Dates | `--anchor-date` shift, fixed at generation | Shifted to the run day; vacancies closing within 14 days are extended to +30 days; ended events are moved +14 days; survey close dates pushed to at least +14 days |
| Guards | Development flag, named target database, exact migration set, collisions with existing accounts and organisations | Refuses a remote or production database unless `SEED_CONFIRM=seed-demo-data`; requires `SEED_PASSWORD` remotely. No migration-set, target-name or collision check. |
| Passwords | Placeholder hash for everyone; 8 test accounts provisioned separately with per-account salts | One shared `SEED_PASSWORD` hash for the 8 logins (confirmed identical live); other accounts get a random password |
| Schema fit | Validated against the migrations (20 static checks, 28 dry-run steps) | Typed against the Prisma client; no separate validation |

Both fit the schema and the API: the live API serves the backend seed's data without errors.

## 2. Data differences

| Area | Approved package | Backend `db:seed` | Live | Classification |
|---|---|---|---|---|
| Organisations, vacancies, events, communities, posts | 9 / 32 / 8 / 6 / 6, IDs and fields preserved | Same | **Agrees** (all fields compared) | Approved baseline match |
| City HQ data | 9 HQs; departments, directory and public announcements | Same | **Agrees** | Approved baseline match |
| Test-account emails | `tolu.adebayo@candidate.example`, `platform-admin@grooveli.example`, plus 6 shared | `tolu@grooveli.example`, `admin@grooveli.example`, plus the same 6 | **Confirmed** backend | Backend seed difference (accepted; update the checklist) |
| User IDs | Mock IDs reused (`cand-demo`, `soc-2`, `user-ifeoma-nwosu`) | `user-<role>` for logins | **Confirmed** backend | Backend seed difference (accepted) |
| `activeOrganizationId` | First membership | Not set (null); the API doesn't default it | **Confirmed** null for all 6 members | Backend seed difference, affects the frontend |
| One account per person | Kofi = `soc-2`, Grace = `soc-3` | Kofi: `user-employee` + `soc-2` + `author-kofi-a`; Grace: `user-amberline-hr` + `soc-3` + `author-grace-a`; 4 more `author-*` | **Confirmed** for the login + `soc-*` duplicates; **Predicted** for `author-*` (supported by community member totals) | Confirmed live data inconsistency |
| Kofi ↔ `emp-kestrel-01` | Name, email and avatar from the persona; 5 reviews renamed | Name and email from the persona; avatar from the record; reviews keep "Thabo Abubakar" | **Confirmed**: link correct, 5 reviews still name "Thabo Abubakar" | Backend seed difference |
| Employee accounts | 7 (persona plus 6 recognition senders) | 1 (persona) | **Confirmed**: Kestrel 5 members, Amberline 2 | Backend seed difference (still least privilege) |
| Recognition sender | Sender's employee account | Ifeoma's account; the display name keeps the real sender | Display **agrees**; `fromUserId` **Predicted** (not exposed) | Not independently verifiable |
| Announcement author | Ifeoma, Daniel, Grace | `authorId` = Ifeoma for all; the display name keeps the real author | Display **agrees**; `authorId` **Predicted** | Not independently verifiable |
| Duplicate applications (11) | Evidence-based canonical records | Keeps the first occurrence | **Confirmed**: the live set is exactly the keep-first set | Backend seed difference |
| Interview `int-seed-2` | Kept (on canonical `app-seed-6`) | Dropped (its application was skipped) | **Confirmed** missing (7 Kestrel interviews) | Backend seed difference, data loss |
| Shortlist `sl-backend` | `app-seed-2`, `app-seed-6` | `app-seed-2` | **Confirmed** | Backend seed difference |
| `fb-k-2` | Excluded (no author exists) | Seeded as non-anonymous, **author Kofi Asante** | **Confirmed** | Confirmed live data inconsistency |
| Survey responses | 39 (anonymous) | 0 (scale mismatch: fixtures 0–10, API 1–5) | **Confirmed**: results null for both surveys | Backend seed difference |
| Policy acknowledgements / reactions | 0 | 0 | **Agrees** | Approved baseline match |
| Activity RSVPs | 13 | 0 | **Confirmed** 0 | Backend seed difference (accepted) |
| Social profile visibility | `private`, discoverable | `public`, discoverable | **Confirmed**: 8 social-only profiles in employer talent search (49, not 41) | Permission or visibility difference |
| Talent discoverability | `profileDiscoverable = false` | Default `true` | **Confirmed**: 40 talent profiles in Social → People (48, not 8) | Permission or visibility difference |
| Candidate demo state | Privacy (connections), saved job, notification, connection, event invitation | Defaults; none seeded | **Confirmed** | Backend seed difference (accepted) |
| Candidate community memberships | None (as in the mock) | com-builders, com-creators | **Confirmed** (`joinedByMe`) | Backend seed difference (accepted) |
| Pay component / structure IDs | `pc-housing-k` | `pc-housing-kestrel-systems` | **Confirmed** | Backend seed difference (accepted) |
| Lifecycle task IDs | Mock IDs | `<employeeId>-<taskId>` | Predicted | Backend seed difference (accepted) |
| Leave `decidedAt` | null | Seed time, for decided requests | Predicted | Backend seed difference (accepted) |
| Platform admin `accountType` | `organization` | `candidate` | Predicted | Backend seed difference (low) |
| Invitation token | Random, generated by PostgreSQL | Random, generated in Node | **Agrees** (pending invitation listed) | Approved baseline match |
| Career content | Not seeded; `db:content` | Same | **Confirmed** loaded: 8 challenges, 5 courses, 3 questions, 6 achievements; 2 of 4 missions apply to the candidate's orientation | Approved baseline match |

## 3. Recommended changes to `db:seed`

These are for the backend team to make. Nothing has been changed.

1. **`fb-k-2`:** skip it (no author exists in the source data). Don't attribute it to `userIds.employee`.
2. **Duplicate applications:** choose the canonical record by the approved rule (DATA_MAPPING §5): referenced first, then progression, then earliest submission. That restores interview `int-seed-2` and the `sl-backend` entry.
3. **Visibility:**
   - set social profiles to `visibility: 'private'`;
   - set talent profiles to `profileDiscoverable: false`.
4. **One account per person:** use the `soc-*` accounts as post authors instead of creating `author-*` accounts. For Kofi and Grace, either sign in as `soc-2`/`soc-3` or link the social profile to the login account.
5. **`activeOrganizationId`:** set it to the first membership for member logins. Alternatively, have login default it; that would be an API change, for the backend team to decide.
6. **Attribution:**
   - use the real authors' accounts for `Announcement.authorId` (Daniel's and Grace's logins exist);
   - for `Recognition.fromUserId`, use accounts for the six senders (approved model) or leave recognition unseeded. Don't attribute it to the org admin.
7. **Reviews:** rename the reviewer from the generated name to "Kofi Asante" in the 5 reviews (`rev-emp-kestrel-06/-11/-16/-21/-26`).
8. **Optional:**
   - seed survey responses (rescale 0–10 → 1–5, or skip);
   - seed the candidate's demo state from the web mock;
   - set the platform admin's `accountType` to `organization`.
9. **Safety:** consider adding the approved package's guards to `db:seed`: exact migration set, named target database, existing-account collision check. Also consider per-account passwords, or a password reset after seeding a publicly reachable database.
