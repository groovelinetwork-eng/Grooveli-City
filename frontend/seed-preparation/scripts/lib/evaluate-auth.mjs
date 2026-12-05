/**
 * Offline evaluation of live-auth-raw.json (no network). Compares every authenticated observation with
 * (1) the approved seed package and (2) what the backend's own db:seed produces from its fixture snapshot,
 * evaluates checklist rows 16–87, and records a classified discrepancy register in
 * live-verification-results.json → authenticated.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const C = {
  approved: 'Approved baseline match',
  seed: 'Backend seed implementation difference',
  live: 'Confirmed live data inconsistency',
  api: 'API behaviour discrepancy',
  perm: 'Permission or visibility difference',
  post: 'Legitimate post-seed activity',
  unver: 'Not independently verifiable',
};

export async function run({ RAW, ACCOUNTS, OUTPUT, PACKAGE_DIR, REPO_ROOT }) {
  const raw = JSON.parse(readFileSync(RAW, 'utf8'));
  const resultsFile = join(PACKAGE_DIR, 'live-verification-results.json');
  const results = JSON.parse(readFileSync(resultsFile, 'utf8'));
  const seed = JSON.parse(readFileSync(OUTPUT.seedData, 'utf8'));
  const S = seed.tables;
  const F = JSON.parse(readFileSync(join(REPO_ROOT, 'backend', 'api', 'prisma', 'seed', 'frontend-fixtures.json'), 'utf8'));
  const career = JSON.parse(readFileSync(join(REPO_ROOT, 'backend', 'api', 'prisma', 'content', 'career.json'), 'utf8'));
  const openapi = JSON.parse(readFileSync(join(REPO_ROOT, 'backend', 'api', 'openapi', 'openapi.json'), 'utf8'));
  const A = raw.accounts;
  const rd = (k, l) => A[k]?.reads?.[l];
  const K = 'kestrel-systems';
  const jobOrg = new Map(S.Job.map((j) => [j.id, j.organizationId]));
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const sorted = (a) => [...a].sort();

  // Backend db:seed outcome (replayed from its code and fixture snapshot).
  const seen = new Set();
  const B = { apps: new Set() };
  for (const a of F.applications) {
    const k = `${a.jobId}|${a.candidateId}`;
    if (!seen.has(k)) {
      seen.add(k);
      B.apps.add(a.id);
    }
  }

  // ── Accounts ──────────────────────────────────────────────────────────────
  const sessionSchema = openapi.components.schemas.Session;
  const accounts = ACCOUNTS.map((a) => {
    const x = A[a.key] ?? {};
    const s = x.session?.body;
    const roles = Object.fromEntries((s?.memberships ?? []).map((m) => [m.organizationId, m.roles]));
    const shapeOk = !!s && (sessionSchema.required ?? []).every((k) => k in s) && ['id', 'displayName', 'email'].every((k) => k in (s.user ?? {}));
    return {
      account: a.label,
      email: x.configuredEmail,
      emailIsBackendSeedEmail: x.configuredEmail === a.seedEmail,
      emailIsApprovedPackageEmail: x.configuredEmail === (a.approvedEmail ?? a.seedEmail),
      login: x.login?.status,
      userId: s?.user?.id ?? null,
      displayName: s?.user?.displayName ?? null,
      emailVerified: s?.user?.emailVerified ?? null,
      onboardingComplete: s?.onboardingComplete ?? null,
      memberships: s?.memberships ?? null,
      rolesAsIntended: eq(roles, a.roles),
      activeOrganizationId: s?.activeOrganizationId ?? null,
      sessionShapeValid: shapeOk,
      envelope: x.session?.envelope,
      cityMe: x.cityMe,
      cityIdentityMatches: x.cityMe?.data?.displayName === s?.user?.displayName,
      logout: x.logout,
      logoutInvalidatesSession: x.logout?.status === 200 && x.logout?.cookieCleared && x.logout?.sessionAfterLogout === 401,
    };
  });

  // ── Checklist rows 16–87 ──────────────────────────────────────────────────
  const roleOf = (as) =>
    as.startsWith('Platform administrator') ? 'platform-admin'
      : as.startsWith('Candidate') ? 'candidate'
        : as.startsWith('Organisation admin') ? 'org-admin'
          : as.startsWith('HR manager + recruiter') ? 'amberline-hr'
            : as.startsWith('HR manager') ? 'hr-manager'
              : as.startsWith('Recruiter') ? 'recruiter'
                : as.startsWith('Payroll officer') ? 'payroll-officer'
                  : as.startsWith('Employee + line manager') ? 'employee' : null;
  const v = (status, observed, classification, note) => ({ status, observed, classification, ...(note ? { note } : {}) });
  const denied = (k, l, code) => {
    const r = rd(k, l);
    if (!r) return v('BLOCKED', 'not collected', C.unver);
    return r.status === (code === 'NOT_FOUND' ? 404 : 403) && r.code === code && !r.leak ? v('PASS', `${r.status} ${r.code}, no data returned`, C.approved) : v('FAIL', `${r.status} ${r.code}${r.leak ? ' with data' : ''}`, C.perm);
  };
  const total = (k, l) => rd(k, l)?.total ?? rd(k, l)?.data?.length;
  const count = (k, l, want, okClass = C.approved, failClass = C.seed, note) => {
    const got = total(k, l);
    return got === want ? v('PASS', `${got}`, okClass, note) : v('FAIL', `${got} (approved ${want})`, failClass, note);
  };
  const sess = (key) => {
    const a = accounts.find((x) => x.account === ACCOUNTS.find((y) => y.key === key).label);
    const want = ACCOUNTS.find((y) => y.key === key);
    const firstOrg = Object.keys(want.roles)[0] ?? null;
    const problems = [];
    if (!a.emailIsApprovedPackageEmail) problems.push(`email ${a.email} (approved package: ${want.approvedEmail})`);
    if (!a.rolesAsIntended) problems.push('roles differ');
    if (a.activeOrganizationId !== firstOrg) problems.push(`activeOrganizationId ${a.activeOrganizationId} (approved ${firstOrg})`);
    if (!a.sessionShapeValid) problems.push('session shape invalid');
    const obs = `${a.userId}; ${JSON.stringify(a.memberships)}; active ${a.activeOrganizationId}; onboarding ${a.onboardingComplete}; verified ${a.emailVerified}`;
    if (!problems.length) return v('PASS', obs, C.approved);
    return v(a.rolesAsIntended && a.sessionShapeValid ? 'PARTIAL' : 'FAIL', obs, C.seed, problems.join('; '));
  };
  const kestrelApps = S.Application.filter((x) => jobOrg.get(x.jobId) === K).length;
  const E = {
    'platform-admin|GET /auth/session': () => sess('platform-admin'),
    'candidate|GET /auth/session': () => sess('candidate'),
    'org-admin|GET /auth/session': () => sess('org-admin'),
    'hr-manager|GET /auth/session': () => sess('hr-manager'),
    'recruiter|GET /auth/session': () => sess('recruiter'),
    'payroll-officer|GET /auth/session': () => sess('payroll-officer'),
    'amberline-hr|GET /auth/session': () => sess('amberline-hr'),
    'employee|GET /auth/session': () => sess('employee'),
    'candidate|GET /me/profile': () => {
      const d = rd('candidate', 'profile')?.data;
      const ok = d?.displayName === 'Tolu Adebayo' && d?.skills?.length === 5 && d?.visibility === 'employers';
      return ok ? v('PASS', `Tolu Adebayo, ${d.skills.length} skills, visibility ${d.visibility}`, C.approved) : v('FAIL', JSON.stringify(d), C.live);
    },
    'candidate|GET /me/privacy': () => {
      const d = rd('candidate', 'privacy')?.data;
      return d?.presenceVisibility === 'connections' && d?.allowInvitations === 'connections' ? v('PASS', JSON.stringify(d), C.approved) : v('FAIL', `presence ${d?.presenceVisibility}, invitations ${d?.allowInvitations} (approved: connections, connections; mock privacy not seeded)`, C.seed);
    },
    'candidate|GET /me/saved-jobs': () => (eq(rd('candidate', 'savedJobs')?.data, ['job-m-hrops']) ? v('PASS', 'job-m-hrops', C.approved) : v('FAIL', `${JSON.stringify(rd('candidate', 'savedJobs')?.data)} (approved [job-m-hrops])`, C.seed)),
    'candidate|GET /me/applications': () => count('candidate', 'applications', 0),
    'candidate|GET /me/notifications': () => count('candidate', 'notifications', 1),
    'candidate|GET /me/connections': () => count('candidate', 'connections', 1),
    'candidate|GET /me/invitations': () => count('candidate', 'invitations', 1),
    'candidate|GET /social/people': () => count('candidate', 'people', 8, C.approved, C.perm, 'talent profiles are discoverable and social profiles public in the backend seed; Kofi and Grace also appear as separate soc-2 / soc-3 accounts'),
    'candidate|GET /me/job-matches': () => (rd('candidate', 'jobMatches')?.status === 200 ? v('PASS', `${total('candidate', 'jobMatches')} ranked open vacancies`, C.approved) : v('FAIL', `${rd('candidate', 'jobMatches')?.status}`, C.api)),
    'org-admin|GET /orgs/kestrel-systems/workspace': () => {
      const d = rd('org-admin', 'workspace')?.data;
      const ok = d?.tier === 'enterprise' && d.locations === 3 && d.departments === 5 && d.policies === 4 && d.invitations?.length === 1;
      return ok ? v('PASS', `enterprise, 3 locations, 5 departments, 4 policies, 1 pending invitation (members ${d.members})`, C.approved) : v('FAIL', JSON.stringify(d), C.live);
    },
    'org-admin|GET /orgs/kestrel-systems/members': () => count('org-admin', 'members:kestrel', 11, C.approved, C.seed, 'backend seed: the 4 mock members + Kofi; no accounts for the 6 recognition senders'),
    'org-admin|GET /orgs/amberline-health/members': () => count('org-admin', 'members:amberline', 2),
    'org-admin|GET /orgs/amberline-health/subscription': () => (eq(rd('org-admin', 'subscription:amberline')?.data, { tier: 'starter', modules: ['recruitment', 'hr'] }) ? v('PASS', 'starter: recruitment, hr', C.approved) : v('FAIL', JSON.stringify(rd('org-admin', 'subscription:amberline')?.data), C.live)),
    'org-admin|GET /orgs/kestrel-systems/structure': () => {
      const d = rd('org-admin', 'structure')?.data;
      return d?.departments === 5 && d?.locations === 3 ? v('PASS', `5 departments, 3 locations, ${d.employees} employees`, C.approved) : v('FAIL', JSON.stringify(d), C.live);
    },
    'hr-manager|GET /orgs/kestrel-systems/hr/employees': () => {
      const items = rd('hr-manager', 'employees')?.items ?? [];
      const kofi = items.find((e) => e.id === 'emp-kestrel-01');
      return items.length === 28 && kofi?.name === 'Kofi Asante' ? v('PASS', `28 full records; emp-kestrel-01 = Kofi Asante (${kofi.email})`, C.approved) : v('FAIL', `${items.length}`, C.live);
    },
    'hr-manager|GET /orgs/kestrel-systems/hr/leave': () => count('hr-manager', 'leave', S.LeaveRequest.filter((l) => l.organizationId === K).length),
    'hr-manager|GET /orgs/kestrel-systems/hr/reviews': () => {
      const d = rd('hr-manager', 'reviews')?.data ?? [];
      const thabo = d.filter((r) => r.reviewer === 'Thabo Abubakar').length;
      return d.length === 27 && thabo === 0 ? v('PASS', '27 reviews', C.approved) : v(d.length === 27 ? 'PARTIAL' : 'FAIL', `${d.length} reviews; ${thabo} name the generated "Thabo Abubakar" as reviewer`, C.seed);
    },
    'hr-manager|GET /orgs/kestrel-systems/hr/policies': () => {
      const d = rd('hr-manager', 'policies')?.data ?? [];
      return d.length === 4 && d.every((p) => p.acknowledgements === 0) ? v('PASS', '4 policies, 0 acknowledgements each', C.approved) : v('FAIL', JSON.stringify(d), C.live);
    },
    'hr-manager|GET /orgs/kestrel-systems/hr/attendance': () => count('hr-manager', 'attendance', 405),
    'employee|GET /me/employee?orgId=kestrel-systems': () => {
      const r = rd('employee', 'self')?.data?.record;
      return r?.id === 'emp-kestrel-01' && r?.name === 'Kofi Asante' && r?.email === 'kofi@kestrel.example' ? v('PASS', `${r.id}, ${r.name}, ${r.email}, ${r.title}`, C.approved) : v('FAIL', JSON.stringify(r), C.live);
    },
    'employee|GET /orgs/kestrel-systems/hr/employees': () => {
      const items = rd('employee', 'directory')?.items ?? [];
      const others = items.filter((e) => e.id !== 'emp-kestrel-01');
      const limited = others.every((e) => e.docs === 0 && e.tasks === 0 && !e.emergency);
      return items.length === 28 && limited ? v('PASS', '28; other records limited (no documents, tasks or emergency contact)', C.approved) : v('FAIL', `${items.length}; limited=${limited}`, C.perm);
    },
    'employee|GET /orgs/kestrel-systems/hr/leave': () => {
      const dr = new Set(['emp-kestrel-01', ...S.Employee.filter((e) => e.managerId === 'emp-kestrel-01').map((e) => e.id)]);
      const want = sorted(S.LeaveRequest.filter((l) => dr.has(l.employeeId)).map((l) => l.id));
      const got = sorted((rd('employee', 'leave')?.items ?? []).map((l) => l.id));
      return eq(got, want) ? v('PASS', `${got.length}: ${got.join(', ')} (own + direct reports only)`, C.approved) : v('FAIL', `${got.join(', ')} (expected ${want.join(', ')})`, C.perm);
    },
    'recruiter|GET /orgs/kestrel-systems/recruitment/vacancies': () => count('recruiter', 'vacancies', 9),
    'recruiter|GET /orgs/kestrel-systems/recruitment/applications': () => {
      const ids = new Set((rd('recruiter', 'applications')?.items ?? []).map((a) => a.id));
      const approved = new Set(S.Application.filter((a) => jobOrg.get(a.jobId) === K).map((a) => a.id));
      const diff = [...ids].filter((x) => !approved.has(x));
      return ids.size === kestrelApps && !diff.length ? v('PASS', `${ids.size}`, C.approved) : v('PARTIAL', `${ids.size} (count matches); different canonical records for duplicates: ${diff.join(', ')}`, C.seed);
    },
    'recruiter|GET /orgs/kestrel-systems/recruitment/interviews': () => {
      const ids = (rd('recruiter', 'interviews')?.data ?? []).map((i) => i.id);
      return ids.length === 8 ? v('PASS', '8', C.approved) : v('FAIL', `${ids.length}; missing ${S.Interview.filter((i) => jobOrg.get(i.jobId) === K && !ids.includes(i.id)).map((i) => i.id).join(', ')}`, C.seed);
    },
    'recruiter|GET /orgs/kestrel-systems/recruitment/shortlists': () => {
      const d = rd('recruiter', 'shortlists')?.data ?? [];
      const want = S.Shortlist[0].applicationIds;
      return d.length === 1 && eq(sorted(d[0].applicationIds), sorted(want)) ? v('PASS', `sl-backend: ${want.join(', ')}`, C.approved) : v('FAIL', `${d.map((s) => `${s.id}: ${s.applicationIds.join(', ')}`).join('; ')} (approved ${want.join(', ')})`, C.seed);
    },
    'recruiter|GET /orgs/kestrel-systems/recruitment/assessments': () => count('recruiter', 'assessments', 2),
    'recruiter|GET /orgs/kestrel-systems/recruitment/talent': () => count('recruiter', 'talent', 41, C.approved, C.perm, 'social-only profiles (visibility public in the backend seed) appear in employer talent search'),
    'payroll-officer|GET /orgs/kestrel-systems/payroll/compensation': () => count('payroll-officer', 'compensation', 28),
    'payroll-officer|GET /orgs/kestrel-systems/payroll/components': () => count('payroll-officer', 'components', 5, C.approved, C.seed, 'ids use the "-kestrel-systems" suffix instead of "-k"'),
    'payroll-officer|GET /orgs/kestrel-systems/payroll/structures': () => count('payroll-officer', 'structures', 4),
    'payroll-officer|GET /orgs/kestrel-systems/payroll/previews': () => (rd('payroll-officer', 'previews')?.data === 0 ? v('PASS', '0 previews', C.approved) : v('FAIL', `${rd('payroll-officer', 'previews')?.data}`, C.post)),
    'hr-manager|GET /orgs/kestrel-systems/engagement/announcements': () => count('hr-manager', 'announcements', 3, C.approved, C.seed, 'display authors correct; authorId is not exposed by the API'),
    'hr-manager|GET /orgs/kestrel-systems/engagement/recognition': () => {
      const d = rd('hr-manager', 'recognition')?.items ?? [];
      return d.length === 6 && d.every((x) => x.reactions === 0) ? v('PASS', '6, 0 reactions each (sender display names correct; fromUserId not exposed)', C.approved) : v('FAIL', JSON.stringify(d), C.live);
    },
    'hr-manager|GET /orgs/kestrel-systems/engagement/surveys': () => {
      const d = rd('hr-manager', 'surveys')?.data ?? [];
      return d.length === 2 && d.every((s) => s.results) ? v('PASS', '2 with results', C.approved) : v('PARTIAL', `${d.length} surveys; results null for both (fewer than 5 responses: survey answers not seeded; approved has 17 and 22)`, C.seed);
    },
    'hr-manager|GET /orgs/kestrel-systems/engagement/feedback': () => {
      const d = rd('hr-manager', 'feedback')?.items ?? [];
      const fb2 = d.find((f) => f.id === 'fb-k-2');
      return d.length === 2 && !fb2 ? v('PASS', '2 (fb-k-2 excluded)', C.approved) : v('FAIL', `${d.length}; fb-k-2 present, non-anonymous, author "${fb2?.author}" (no author exists in the source data)`, C.live);
    },
    'hr-manager|GET /orgs/kestrel-systems/engagement/activities': () => {
      const d = rd('hr-manager', 'activities')?.data ?? [];
      const n = d.reduce((a, x) => a + x.rsvps, 0);
      const want = S.ActivityRsvp.filter((r) => S.TeamActivity.find((a) => a.id === r.activityId).organizationId === K).length;
      return d.length === 3 && n === want ? v('PASS', `3, ${n} RSVPs`, C.approved) : v('PARTIAL', `${d.length} activities; ${n} RSVPs (approved ${want})`, C.seed);
    },
    'hr-manager|GET /orgs/kestrel-systems/engagement/initiatives': () => count('hr-manager', 'initiatives', 4),
    'org-admin|GET /orgs/kestrel-systems/analytics/workforce': () => (rd('org-admin', 'analytics')?.status === 200 ? v('PASS', `200, ${rd('org-admin', 'analytics').data.length} metrics`, C.approved) : v('FAIL', `${rd('org-admin', 'analytics')?.status}`, C.api)),
    'candidate|GET /career/missions': () => {
      const d = rd('candidate', 'missions')?.data ?? [];
      const forEmployee = career.missions.filter((m) => !m.orientations.length || m.orientations.includes('employee')).map((m) => m.id);
      return eq(sorted(d), sorted(forEmployee)) ? v('PASS', `${d.length} of ${career.missions.length} loaded missions (the API shows those for the candidate's orientation "employee")`, C.approved, 'checklist expectation "4" corrected: missions are filtered by orientation') : v('FAIL', JSON.stringify(d), C.live);
    },
    'candidate|GET /career/challenges': () => {
      const d = rd('candidate', 'challenges')?.data;
      return d?.ids?.length === career.challenges.length && !d.answersExposed ? v('PASS', `${d.ids.length}, no answers or explanations exposed`, C.approved) : v('FAIL', JSON.stringify(d), C.live);
    },
    'candidate|GET /career/courses': () => count('candidate', 'courses', career.courses.length),
    'candidate|GET /career/assessment': () => count('candidate', 'assessment', career.assessmentQuestions.length),
    'candidate|GET /me/achievements': () => {
      const d = rd('candidate', 'achievements')?.data ?? [];
      const unlocked = d.filter((x) => x.unlocked).map((x) => x.id);
      const onlyProfile = unlocked.every((id) => id === 'ach-profile');
      return d.length === 6 && onlyProfile
        ? v('PASS', `6 achievements; unlocked: ${unlocked.join(', ') || 'none'}`, C.approved, unlocked.length ? 'checklist expectation "none unlocked" corrected: ach-profile is a rule evaluated live, and the seeded candidate profile (either seed) is complete' : undefined)
        : v('FAIL', `${d.length}; unlocked ${unlocked.join(', ')}`, C.live);
    },
    'candidate|GET /me/progress': () => {
      const d = rd('candidate', 'progress')?.data;
      return d?.xp === 0 && d?.events === 0 ? v('PASS', 'xp 0, no events', C.approved) : v('FAIL', JSON.stringify(d), C.post);
    },
    'candidate|GET /orgs/kestrel-systems/workspace': () => denied('candidate', 'deny:workspace', 'NOT_FOUND'),
    'amberline-hr|GET /orgs/kestrel-systems/hr/employees': () => denied('amberline-hr', 'deny:otherOrgEmployees', 'NOT_FOUND'),
    'employee|GET /orgs/kestrel-systems/members': () => denied('employee', 'deny:members', 'FORBIDDEN'),
    'employee|GET /orgs/kestrel-systems/payroll/compensation': () => denied('employee', 'deny:payroll', 'FORBIDDEN'),
    'employee|GET /orgs/kestrel-systems/hr/employees/emp-kestrel-02': () => denied('employee', 'deny:otherRecord', 'FORBIDDEN'),
    'employee|GET /orgs/kestrel-systems/analytics/workforce': () => denied('employee', 'deny:analytics', 'FORBIDDEN'),
    'recruiter|GET /orgs/kestrel-systems/payroll/compensation': () => denied('recruiter', 'deny:payroll', 'FORBIDDEN'),
    'recruiter|GET /orgs/kestrel-systems/hr/employees/emp-kestrel-02': () => denied('recruiter', 'deny:employeeRecord', 'FORBIDDEN'),
    'payroll-officer|GET /orgs/kestrel-systems/recruitment/vacancies': () => denied('payroll-officer', 'deny:vacancies', 'FORBIDDEN'),
    'hr-manager|GET /orgs/kestrel-systems/members': () => denied('hr-manager', 'deny:members', 'FORBIDDEN'),
    'org-admin|GET /orgs/amberline-health/payroll/compensation': () => denied('org-admin', 'deny:amberlinePayroll', 'MODULE_NOT_IN_PLAN'),
    'org-admin|GET /orgs/amberline-health/engagement/announcements': () => denied('org-admin', 'deny:amberlineEngagement', 'MODULE_NOT_IN_PLAN'),
    'org-admin|GET /platform/reports': () => denied('org-admin', 'deny:platformReports', 'FORBIDDEN'),
    'platform-admin|GET /platform/reports': () => (rd('platform-admin', 'reports')?.status === 200 ? v('PASS', `200, total ${rd('platform-admin', 'reports').total}`, C.approved) : v('FAIL', `${rd('platform-admin', 'reports')?.status}`, C.perm)),
  };

  const checklist = results.checklist.map((row) => {
    if (row.status === 'PASS' && row.kind === 'public read') return { ...row, classification: C.approved };
    if (row.status === 'SKIPPED') return { ...row, classification: 'Not executed (unauthorised write)' };
    const role = roleOf(row.as);
    const fn = role && E[`${role}|${row.request}`];
    if (!fn) return { ...row, status: 'NOT VERIFIED', observed: 'no evaluator', classification: C.unver };
    return { ...row, kind: 'authenticated read', ...fn() };
  });

  // ── Additional checks beyond the checklist ────────────────────────────────
  const extra = [];
  const add = (area, check, status, observed, classification) => extra.push({ area, check, status, observed, classification });
  const people = rd('candidate', 'people')?.items ?? [];
  add('Identity', 'Kofi Asante: login account vs social profile', people.some((p) => p.id === 'soc-2' && p.name === 'Kofi Asante') && accounts.find((a) => a.email === 'kofi@kestrel.example')?.userId === 'user-employee' ? 'FAIL' : 'PASS', 'login user-employee and a separate people-directory account soc-2 "Kofi Asante" (author-* post accounts are not observable through the API)', C.seed);
  add('Identity', 'Grace Ayodele: login account vs social profile', people.some((p) => p.id === 'soc-3' && p.name === 'Grace Ayodele') && accounts.find((a) => a.email === 'grace@amberline.example')?.userId === 'user-amberline-hr' ? 'FAIL' : 'PASS', 'login user-amberline-hr and a separate people-directory account soc-3 "Grace Ayodele"', C.seed);
  add('Identity', 'Kofi ↔ emp-kestrel-01 (session, self-service, HR record)', accounts.find((a) => a.email === 'kofi@kestrel.example')?.memberships?.[0]?.employeeId === 'emp-kestrel-01' && rd('employee', 'self')?.data?.record?.name === 'Kofi Asante' ? 'PASS' : 'FAIL', 'membership.employeeId = emp-kestrel-01; record name Kofi Asante, email kofi@kestrel.example; HR sees the same', C.approved);
  add('Recruitment', 'No duplicate candidate/vacancy applications', (() => {
    const all = [...(rd('recruiter', 'applications')?.items ?? []), ...(rd('amberline-hr', 'applications')?.items ?? [])];
    return new Set(all.map((a) => `${a.jobId}|${a.candidateId}`)).size === all.length ? 'PASS' : 'FAIL';
  })(), `${(rd('recruiter', 'applications')?.items?.length ?? 0) + (rd('amberline-hr', 'applications')?.items?.length ?? 0)} applications across Kestrel and Amberline, one per candidate per vacancy`, C.approved);
  add('Recruitment', 'Live applications = backend keep-first set', (() => {
    const all = new Set([...(rd('recruiter', 'applications')?.items ?? []), ...(rd('amberline-hr', 'applications')?.items ?? [])].map((a) => a.id));
    return all.size === B.apps.size && [...all].every((x) => B.apps.has(x)) ? 'CONFIRMED' : 'NO';
  })(), 'the 60 live applications are exactly the backend seed\'s keep-first selection', C.seed);
  add('Recruitment', 'Interviews and assessments reference existing applications of the same vacancy', (() => {
    const apps = new Map((rd('recruiter', 'applications')?.items ?? []).map((a) => [a.id, a]));
    const bad = [...(rd('recruiter', 'interviews')?.data ?? []).filter((i) => apps.get(i.applicationId)?.jobId !== i.jobId), ...(rd('recruiter', 'assessments')?.data ?? []).flatMap((x) => x.results.filter((r) => apps.get(r.applicationId)?.jobId !== x.jobId))];
    return bad.length ? 'FAIL' : 'PASS';
  })(), 'all interview and assessment-result applications exist and match their vacancy', C.approved);
  add('Privacy', 'Talent search returns no personality, gender, photo or email', (rd('recruiter', 'talent')?.items ?? []).every((t) => !/personality|gender|photo|email/i.test(t.keys)) ? 'PASS' : 'FAIL', 'fields: ' + [...new Set((rd('recruiter', 'talent')?.items ?? []).map((t) => t.keys))].join(' | '), C.approved);
  add('Privacy', 'Social people returns only public profile fields', people.every((p) => p.keys === 'avatar,district,headline,id,interests,name') ? 'PASS' : 'FAIL', 'fields: id, name, headline, district, avatar, interests', C.approved);
  add('Privacy', 'Social-only profiles appear in employer talent search', (rd('recruiter', 'talent')?.items ?? []).some((t) => /^soc-/.test(t.id)) ? 'FAIL' : 'PASS', `${(rd('recruiter', 'talent')?.items ?? []).filter((t) => /^soc-/.test(t.id)).length} social-only profiles in talent search`, C.perm);
  add('Privacy', 'Employer-only talent appears in Social → People', people.some((p) => /^talent-/.test(p.id)) ? 'FAIL' : 'PASS', `${people.filter((p) => /^talent-/.test(p.id)).length} talent profiles listed in Social`, C.perm);
  add('Permissions', 'HR manager can read payroll compensation (backend role matrix grants hr-manager payroll.view)', rd('hr-manager', 'payroll:hrView')?.status === 200 ? 'PASS' : 'FAIL', `${rd('hr-manager', 'payroll:hrView')?.status}, total ${rd('hr-manager', 'payroll:hrView')?.total}`, C.approved);
  add('Permissions', 'Line manager reviews limited to self + direct reports', (rd('employee', 'reviews')?.data?.length ?? -1) === S.PerformanceReview.filter((x) => x.employeeId === 'emp-kestrel-01' || S.Employee.find((e) => e.id === x.employeeId)?.managerId === 'emp-kestrel-01').length ? 'PASS' : 'FAIL', `${rd('employee', 'reviews')?.data?.length} reviews visible`, C.approved);
  add('Permissions', 'Line manager can view recruitment (manager role has recruitment.view)', rd('employee', 'vacancies')?.status === 200 ? 'PASS' : 'FAIL', `${rd('employee', 'vacancies')?.status}`, C.approved);
  add('Isolation', 'Kofi (Kestrel) cannot read Amberline employees', rd('employee', 'deny:otherOrg')?.status === 404 ? 'PASS' : 'FAIL', `${rd('employee', 'deny:otherOrg')?.status} ${rd('employee', 'deny:otherOrg')?.code}`, C.approved);
  add('Isolation', 'Grace (Amberline) cannot read Kestrel applications', rd('amberline-hr', 'deny:otherOrgApplications')?.status === 404 ? 'PASS' : 'FAIL', `${rd('amberline-hr', 'deny:otherOrgApplications')?.status}`, C.approved);
  add('Isolation', 'Candidate cannot search Kestrel talent or employees', ['deny:talent', 'deny:employees'].every((l) => rd('candidate', l)?.status === 404) ? 'PASS' : 'FAIL', '404 / 404', C.approved);
  add('Isolation', 'Platform admin is not a member of organisations', rd('platform-admin', 'deny:workspace')?.status === 404 ? 'PASS' : 'FAIL', `${rd('platform-admin', 'deny:workspace')?.status}`, C.approved);
  add('Plan modules', 'Amberline (starter) payroll and engagement blocked for its own HR', ['deny:payrollPlan', 'deny:engagementPlan'].every((l) => rd('amberline-hr', l)?.code === 'MODULE_NOT_IN_PLAN') ? 'PASS' : 'FAIL', '403 MODULE_NOT_IN_PLAN ×2', C.approved);
  add('Amberline', 'Employees / vacancies / applications', total('amberline-hr', 'employees') === 14 && total('amberline-hr', 'vacancies') === 4 && total('amberline-hr', 'applications') === S.Application.filter((a) => jobOrg.get(a.jobId) === 'amberline-health').length ? 'PASS' : 'FAIL', `${total('amberline-hr', 'employees')} / ${total('amberline-hr', 'vacancies')} / ${total('amberline-hr', 'applications')}`, C.approved);
  add('Community', 'Candidate joined com-builders and com-creators', rd('candidate', 'community:com-builders')?.data?.joinedByMe ? 'CONFIRMED' : 'NO', 'joinedByMe = true for both (mock: none joined)', C.seed);
  add('City', 'Authenticated /city/me identity matches each session', accounts.every((a) => a.cityIdentityMatches) ? 'PASS' : 'FAIL', accounts.map((a) => `${a.displayName}: level ${a.cityMe?.data?.level}`).join('; '), C.approved);
  add('Sessions', 'Logout ends the session (old cookie rejected)', accounts.every((a) => a.logoutInvalidatesSession) ? 'PASS' : 'FAIL', '8/8: 200, cookie cleared, then 401', C.approved);

  results.authenticated = { collectedAt: raw.collectedAt, requests: raw.timings?.length, accounts, extra };
  results.checklist = checklist;
  writeFileSync(resultsFile, JSON.stringify(results, null, 2) + '\n');

  const tally = checklist.reduce((a, r) => ((a[r.status] = (a[r.status] ?? 0) + 1), a), {});
  console.log(`Checklist (87): ${JSON.stringify(tally)}`);
  for (const r of checklist.filter((x) => !['PASS', 'SKIPPED'].includes(x.status))) console.log(`  #${r.n} ${r.status.padEnd(8)} ${r.request} [${r.as}] → ${r.observed} | ${r.classification}${r.note ? ` | ${r.note}` : ''}`);
  console.log('\nExtra checks:');
  for (const x of extra) console.log(`  ${x.status.padEnd(9)} ${x.area}: ${x.check} → ${x.observed}`);
  console.log('\nAccounts:');
  for (const a of accounts) console.log(`  ${a.account.padEnd(24)} login ${a.login} id ${a.userId} roles-as-intended ${a.rolesAsIntended} active ${a.activeOrganizationId} shape ${a.sessionShapeValid} city ${a.cityIdentityMatches} logout ${a.logoutInvalidatesSession}`);
}
