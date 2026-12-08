#!/usr/bin/env node
/**
 * Step 0B, authenticated phase.
 *
 *   node frontend/seed-preparation/scripts/verify-live-auth.mjs --collect   signs in to the 8 test accounts (once each),
 *                                                                          reads, signs out; writes live-auth-raw.json
 *   node frontend/seed-preparation/scripts/verify-live-auth.mjs            evaluates live-auth-raw.json offline (no network)
 *
 * Credentials come from frontend/seed-preparation/.env.verification.local (git-ignored). They are held in
 * memory only, never printed, never written. Session cookies are kept per account (isolated jars) in
 * memory only. Allowed requests: GET anything, POST /auth/login, POST /auth/logout. Anything else throws.
 * Login is attempted exactly once per account; a failure is recorded and that account's checks are BLOCKED.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OPENAPI, OUTPUT, PACKAGE_DIR, REPO_ROOT } from './lib/paths.mjs';

const RAW = process.env.VERIFY_RAW_FILE ?? join(PACKAGE_DIR, 'live-auth-raw.json');
const ACCOUNTS = [
  { key: 'candidate', env: 'CANDIDATE', label: 'Candidate', seedEmail: 'tolu@grooveli.example', approvedEmail: 'tolu.adebayo@candidate.example', roles: {} },
  { key: 'org-admin', env: 'ORG_ADMIN', label: 'Organisation admin', seedEmail: 'ifeoma@kestrel.example', roles: { 'kestrel-systems': ['org-admin'], 'amberline-health': ['org-admin'] } },
  { key: 'hr-manager', env: 'HR_MANAGER', label: 'HR manager', seedEmail: 'daniel@kestrel.example', roles: { 'kestrel-systems': ['hr-manager'] } },
  { key: 'recruiter', env: 'RECRUITER', label: 'Recruiter', seedEmail: 'zainab@kestrel.example', roles: { 'kestrel-systems': ['recruiter'] } },
  { key: 'payroll-officer', env: 'PAYROLL_OFFICER', label: 'Payroll officer', seedEmail: 'chidi@kestrel.example', roles: { 'kestrel-systems': ['payroll-officer'] } },
  { key: 'employee', env: 'EMPLOYEE', label: 'Employee + line manager', seedEmail: 'kofi@kestrel.example', roles: { 'kestrel-systems': ['employee', 'manager'] } },
  { key: 'amberline-hr', env: 'AMBERLINE_HR', label: 'HR manager + recruiter', seedEmail: 'grace@amberline.example', roles: { 'amberline-health': ['hr-manager', 'recruiter'] } },
  { key: 'platform-admin', env: 'PLATFORM_ADMIN', label: 'Platform administrator', seedEmail: 'admin@grooveli.example', approvedEmail: 'platform-admin@grooveli.example', roles: {} },
];

if (process.argv.includes('--collect')) await collect();
else await evaluate();

// ════════════════════════════════════════════════════════════════════════════
// Collect (network)
// ════════════════════════════════════════════════════════════════════════════
async function collect() {
  const envFile = process.env.VERIFY_ENV_FILE ?? join(PACKAGE_DIR, '.env.verification.local');
  const env = {};
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#')) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  const BASE = (env.GROOVELI_API_URL || 'https://grooveli-city.onrender.com/api/v1').replace(/\/$/, '');
  const secrets = new Set(ACCOUNTS.map((a) => env[`VERIFY_${a.env}_PASSWORD`]).filter(Boolean));
  const scrub = (s) => {
    let out = String(s);
    for (const x of secrets) out = out.split(x).join('[redacted]');
    return out.replace(/grooveli_session=[^;\s]+/g, 'grooveli_session=[redacted]');
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const timings = [];

  // Warm the server so a cold start doesn't hit a login.
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(150_000) });
      if (r.ok) break;
    } catch {
      /* retry warm-up only */
    }
  }

  class Jar {
    cookie = null;
    async req(method, path, body) {
      const allowed = method === 'GET' || (method === 'POST' && (path === '/auth/login' || path === '/auth/logout'));
      if (!allowed) throw new Error(`Refused non-read request ${method} ${path}`);
      await sleep(Number(process.env.VERIFY_PACE_MS ?? 650)); // stay well under 120 requests/minute
      const headers = { accept: 'application/json' };
      if (body) headers['content-type'] = 'application/json';
      if (this.cookie) headers.cookie = this.cookie;
      const t0 = performance.now();
      let res;
      try {
        res = await fetch(`${BASE}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: 'manual', signal: AbortSignal.timeout(60_000) });
      } catch (e) {
        timings.push({ path, status: 'error', ms: Math.round(performance.now() - t0) });
        return { status: 0, error: e.name };
      }
      const ms = Math.round(performance.now() - t0);
      timings.push({ path, status: res.status, ms });
      for (const c of res.headers.getSetCookie?.() ?? []) {
        const m = c.match(/^grooveli_session=([^;]*)/);
        if (m) this.cookie = m[1] && !/Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(c) ? `grooveli_session=${m[1]}` : null;
      }
      let json = null;
      try {
        json = JSON.parse(await res.text());
      } catch {
        /* non-JSON */
      }
      return { status: res.status, ms, body: json };
    }
    async all(path) {
      const items = [];
      let total = null;
      let status = 0;
      let code;
      for (let page = 1; page <= 50; page++) {
        const r = await this.req('GET', `${path}${path.includes('?') ? '&' : '?'}page=${page}&pageSize=100`);
        status = r.status;
        code = r.body?.error?.code;
        if (r.status !== 200) break;
        items.push(...(r.body.data.items ?? []));
        total = r.body.data.total;
        if (items.length >= total || !(r.body.data.items ?? []).length) break;
      }
      return { status, code, total, items };
    }
  }

  const raw = { collectedAt: new Date().toISOString(), api: BASE, accounts: {} };
  const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o && k in o).map((k) => [k, o[k]]));

  for (const a of ACCOUNTS) {
    const email = env[`VERIFY_${a.env}_EMAIL`];
    const password = env[`VERIFY_${a.env}_PASSWORD`];
    const out = (raw.accounts[a.key] = { label: a.label, configuredEmail: email ?? null, expectedSeedEmail: a.seedEmail });
    if (!email || !password) {
      out.login = { status: 'not-configured' };
      continue;
    }
    const jar = new Jar();
    const login = await jar.req('POST', '/auth/login', { email, password });
    out.login = { status: login.status, code: login.body?.error?.code ?? null, cookieIssued: !!jar.cookie };
    if (login.status !== 200 || !jar.cookie) continue; // never retry

    const s = await jar.req('GET', '/auth/session');
    out.session = { status: s.status, body: s.body?.data ?? null, envelope: s.body ? Object.keys(s.body) : null };
    const cm = await jar.req('GET', '/city/me');
    out.cityMe = { status: cm.status, data: cm.body?.data ? { displayName: cm.body.data.displayName, level: cm.body.data.level, levelProgress: cm.body.data.levelProgress, hasAvatar: !!cm.body.data.avatar } : cm.body?.data ?? null };
    const R = (out.reads = {});
    const safe = (fn, value) => {
      try {
        return { data: fn(value) };
      } catch (e) {
        return { extractError: e.message };
      }
    };
    const get = async (label, path, fn) => {
      const r = await jar.req('GET', path);
      R[label] = { path, status: r.status, code: r.body?.error?.code ?? null, ...(r.status === 200 && fn ? safe(fn, r.body?.data) : {}) };
      if (r.status !== 200) R[label].leak = r.body?.data != null;
    };
    const getAll = async (label, path, fn) => {
      const r = await jar.all(path);
      const x = r.status === 200 && fn ? safe((items) => items.map(fn), r.items) : {};
      R[label] = { path, status: r.status, code: r.code ?? null, total: r.total, ...(x.data ? { items: x.data } : x) };
    };
    const K = 'kestrel-systems';
    const A = 'amberline-health';

    if (a.key === 'candidate') {
      await get('profile', '/me/profile', (d) => ({ keys: Object.keys(d).sort(), headline: d.headline, skills: d.skills?.map((x) => x.name), interests: d.interests, visibility: d.visibility, homeDistrict: d.homeDistrict, displayName: d.displayName }));
      await get('privacy', '/me/privacy', (d) => d);
      await get('savedJobs', '/me/saved-jobs', (d) => d);
      await getAll('applications', '/me/applications', (x) => x.id);
      await getAll('notifications', '/me/notifications', (x) => ({ id: x.id, kind: x.kind }));
      await get('connections', '/me/connections', (d) => d);
      await get('invitations', '/me/invitations', (d) => d.map((x) => pick(x, ['id', 'eventId', 'status', 'direction'])));
      await getAll('people', '/social/people', (x) => ({ id: x.id, name: x.name, district: x.district, keys: Object.keys(x).sort().join(',') }));
      await getAll('jobMatches', '/me/job-matches', (x) => ({ id: x.job?.id ?? x.id, score: x.match?.score ?? x.score }));
      await get('interviews', '/me/interviews', (d) => d.length);
      await get('missions', '/career/missions', (d) => d.map((x) => x.id));
      await get('challenges', '/career/challenges', (d) => ({ ids: d.map((x) => x.id), answersExposed: d.some((c) => (c.questions ?? []).some((q) => 'answer' in q || 'explanation' in q)) }));
      await get('courses', '/career/courses', (d) => d.map((x) => x.id));
      await get('assessment', '/career/assessment', (d) => d.map((x) => x.id));
      await get('achievements', '/me/achievements', (d) => d.map((x) => ({ id: x.id, unlocked: x.unlocked })));
      await get('progress', '/me/progress', (d) => ({ xp: d.progress?.xp, level: d.progress?.level, events: d.events?.length }));
      for (const id of ['com-builders', 'com-creators']) await get(`community:${id}`, `/social/communities/${id}`, (d) => ({ members: d.members, joinedByMe: d.joinedByMe }));
      await get('deny:workspace', `/orgs/${K}/workspace`);
      await get('deny:talent', `/orgs/${K}/recruitment/talent`);
      await get('deny:employees', `/orgs/${K}/hr/employees`);
    }
    if (a.key === 'org-admin') {
      await get('workspace', `/orgs/${K}/workspace`, (d) => ({ tier: d.tier, locations: d.locations?.length, departments: d.departments?.length, policies: d.policies?.length, members: d.members?.length, invitations: d.invitations?.map((i) => pick(i, ['id', 'status'])), setupChecklist: d.setupChecklist, workflows: d.workflows?.length }));
      await getAll('members:kestrel', `/orgs/${K}/members`, (x) => ({ id: x.id, name: x.name, roles: x.roles, status: x.status }));
      await getAll('members:amberline', `/orgs/${A}/members`, (x) => ({ id: x.id, name: x.name, roles: x.roles, status: x.status }));
      await get('subscription:kestrel', `/orgs/${K}/subscription`, (d) => d);
      await get('subscription:amberline', `/orgs/${A}/subscription`, (d) => d);
      await get('structure', `/orgs/${K}/structure`, (d) => ({ keys: Object.keys(d), departments: d.departments?.length, locations: d.locations?.length, employees: d.employees?.length }));
      await get('analytics', `/orgs/${K}/analytics/workforce`, (d) => (Array.isArray(d) ? d.map((x) => x.key) : Object.keys(d)));
      await get('deny:amberlinePayroll', `/orgs/${A}/payroll/compensation`);
      await get('deny:amberlineEngagement', `/orgs/${A}/engagement/announcements`);
      await get('deny:platformReports', '/platform/reports');
    }
    if (a.key === 'hr-manager') {
      await getAll('employees', `/orgs/${K}/hr/employees`, (x) => ({ id: x.id, name: x.name, title: x.title, departmentId: x.departmentId, managerId: x.managerId, status: x.status, publicDirectory: x.publicDirectory, docs: x.documents?.length ?? 0, tasks: x.lifecycleTasks?.length ?? 0, emergency: !!x.emergencyContact, ...(x.id === 'emp-kestrel-01' ? { email: x.email } : {}) }));
      await getAll('leave', `/orgs/${K}/hr/leave`, (x) => ({ id: x.id, employeeId: x.employeeId, status: x.status, decidedBy: x.decidedBy ?? null }));
      await get('reviews', `/orgs/${K}/hr/reviews`, (d) => d.map((x) => ({ id: x.id, employeeId: x.employeeId, reviewer: x.reviewer })));
      await get('policies', `/orgs/${K}/hr/policies`, (d) => d.map((x) => ({ id: x.id, acknowledgements: x.acknowledgements })));
      await getAll('attendance', `/orgs/${K}/hr/attendance`, null);
      await getAll('announcements', `/orgs/${K}/engagement/announcements`, (x) => ({ id: x.id, author: x.author, audience: x.audience }));
      await getAll('recognition', `/orgs/${K}/engagement/recognition`, (x) => ({ id: x.id, from: x.from, toEmployeeId: x.toEmployeeId, reactions: x.reactions }));
      await get('surveys', `/orgs/${K}/engagement/surveys`, (d) => d.map((x) => ({ id: x.id, status: x.status, anonymous: x.anonymous, respondedByMe: x.respondedByMe, results: x.results == null ? null : { keys: Object.keys(x.results), responses: x.results.responses ?? x.results.count ?? x.results.total ?? null } })));
      await getAll('feedback', `/orgs/${K}/engagement/feedback`, (x) => ({ id: x.id, anonymous: x.anonymous, author: x.author ?? null }));
      await get('activities', `/orgs/${K}/engagement/activities`, (d) => d.map((x) => ({ id: x.id, rsvps: x.rsvps?.length ?? 0 })));
      await get('initiatives', `/orgs/${K}/engagement/initiatives`, (d) => d.map((x) => x.id));
      await getAll('payroll:hrView', `/orgs/${K}/payroll/compensation`, null);
      await get('deny:members', `/orgs/${K}/members`);
    }
    if (a.key === 'recruiter') {
      await getAll('vacancies', `/orgs/${K}/recruitment/vacancies`, (x) => ({ id: x.id, status: x.status }));
      await getAll('applications', `/orgs/${K}/recruitment/applications`, (x) => ({ id: x.id, jobId: x.jobId, candidateId: x.candidateId, status: x.status, candidateName: x.candidateName }));
      await get('interviews', `/orgs/${K}/recruitment/interviews`, (d) => d.map((x) => ({ id: x.id, applicationId: x.applicationId, jobId: x.jobId, candidateId: x.candidateId })));
      await get('shortlists', `/orgs/${K}/recruitment/shortlists`, (d) => d.map((x) => ({ id: x.id, jobId: x.jobId, applicationIds: x.applicationIds })));
      await get('assessments', `/orgs/${K}/recruitment/assessments`, (d) => d.map((x) => ({ id: x.id, jobId: x.jobId, results: (x.results ?? []).map((r) => ({ applicationId: r.applicationId, reviewer: r.reviewer })) })));
      await getAll('talent', `/orgs/${K}/recruitment/talent`, (x) => ({ id: x.id, name: x.name, keys: Object.keys(x).sort().join(',') }));
      await get('deny:payroll', `/orgs/${K}/payroll/compensation`);
      await get('deny:employeeRecord', `/orgs/${K}/hr/employees/emp-kestrel-02`);
    }
    if (a.key === 'payroll-officer') {
      await getAll('compensation', `/orgs/${K}/payroll/compensation`, (x) => ({ employeeId: x.employeeId, structureId: x.structureId }));
      await get('components', `/orgs/${K}/payroll/components`, (d) => d.map((x) => x.id));
      await get('structures', `/orgs/${K}/payroll/structures`, (d) => d.map((x) => x.id));
      await get('previews', `/orgs/${K}/payroll/previews`, (d) => d.length);
      await get('deny:vacancies', `/orgs/${K}/recruitment/vacancies`);
    }
    if (a.key === 'employee') {
      await get('self', `/me/employee?orgId=${K}`, (d) => ({ record: pick(d.record, ['id', 'name', 'email', 'title', 'departmentId', 'managerId']), leave: d.leave?.length, policiesToAcknowledge: d.policiesToAcknowledge?.length, payslips: d.payslips?.length }));
      await getAll('directory', `/orgs/${K}/hr/employees`, (x) => ({ id: x.id, docs: x.documents?.length ?? 0, tasks: x.lifecycleTasks?.length ?? 0, emergency: !!x.emergencyContact }));
      await getAll('leave', `/orgs/${K}/hr/leave`, (x) => ({ id: x.id, employeeId: x.employeeId }));
      await get('reviews', `/orgs/${K}/hr/reviews`, (d) => d.map((x) => ({ id: x.id, employeeId: x.employeeId })));
      await getAll('vacancies', `/orgs/${K}/recruitment/vacancies`, null);
      await get('deny:members', `/orgs/${K}/members`);
      await get('deny:payroll', `/orgs/${K}/payroll/compensation`);
      await get('deny:otherRecord', `/orgs/${K}/hr/employees/emp-kestrel-02`);
      await get('deny:analytics', `/orgs/${K}/analytics/workforce`);
      await get('deny:otherOrg', `/orgs/${A}/hr/employees`);
    }
    if (a.key === 'amberline-hr') {
      await getAll('employees', `/orgs/${A}/hr/employees`, (x) => x.id);
      await getAll('vacancies', `/orgs/${A}/recruitment/vacancies`, (x) => x.id);
      await getAll('applications', `/orgs/${A}/recruitment/applications`, (x) => ({ id: x.id, jobId: x.jobId, candidateId: x.candidateId, status: x.status }));
      await get('deny:otherOrgEmployees', `/orgs/${K}/hr/employees`);
      await get('deny:otherOrgApplications', `/orgs/${K}/recruitment/applications`);
      await get('deny:payrollPlan', `/orgs/${A}/payroll/compensation`);
      await get('deny:engagementPlan', `/orgs/${A}/engagement/announcements`);
    }
    if (a.key === 'platform-admin') {
      await getAll('reports', '/platform/reports', (x) => pick(x, ['id', 'status', 'targetType']));
      await get('deny:workspace', `/orgs/${K}/workspace`);
    }

    // Logout, then prove the old session no longer works.
    const oldCookie = jar.cookie;
    const lo = await jar.req('POST', '/auth/logout');
    const cleared = jar.cookie === null;
    jar.cookie = oldCookie;
    const after = await jar.req('GET', '/auth/session');
    jar.cookie = null;
    out.logout = { status: lo.status, cookieCleared: cleared, sessionAfterLogout: after.status, code: after.body?.error?.code ?? null };
  }
  raw.timings = timings;
  const text = scrub(JSON.stringify(raw, null, 2));
  for (const x of secrets) if (text.includes(x)) throw new Error('secret found in output; aborting write');
  writeFileSync(RAW, text + '\n');
  const logins = Object.values(raw.accounts).map((x) => `${x.label}: ${x.login.status}`).join('; ');
  console.log(`Collected (${timings.length} requests). Logins: ${logins}`);
}

// ════════════════════════════════════════════════════════════════════════════
// Evaluate (offline)
// ════════════════════════════════════════════════════════════════════════════
async function evaluate() {
  await import('./lib/evaluate-auth.mjs').then((m) => m.run({ RAW, ACCOUNTS, OUTPUT, PACKAGE_DIR, REPO_ROOT, OPENAPI }));
}
