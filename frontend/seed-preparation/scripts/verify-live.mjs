#!/usr/bin/env node
/**
 * Step 0B: non-destructive verification of the live API against the approved seed baseline.
 *
 *   node frontend/seed-preparation/scripts/verify-live.mjs
 *   GROOVELI_API_URL=https://<host>/api/v1 node frontend/seed-preparation/scripts/verify-live.mjs
 *
 * Public phase only: every request is a GET (enforced below). It never logs in,
 * never sends a body, and never prints secrets (there are none in this phase).
 * Authenticated checks are listed as BLOCKED until test credentials are provided
 * through a separate, explicitly authorised run.
 *
 * Writes live-verification-results.json (sanitised: no cookies, no tokens) next to the package.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadMockSources, OPENAPI, OUTPUT, PACKAGE_DIR, REPO_ROOT, requireTypeStripping } from './lib/paths.mjs';

requireTypeStripping();
const BASE = (process.env.GROOVELI_API_URL ?? 'https://grooveli-city.onrender.com/api/v1').replace(/\/$/, '');
const ORIGIN = new URL(BASE).origin;
const seed = JSON.parse(readFileSync(OUTPUT.seedData, 'utf8'));
const S = seed.tables;
const repoOpenapi = JSON.parse(readFileSync(OPENAPI, 'utf8'));
const backendSeed = JSON.parse(readFileSync(join(REPO_ROOT, 'backend', 'api', 'prisma', 'seed', 'frontend-fixtures.json'), 'utf8'));
const { domain: D } = await loadMockSources();

// ── HTTP (GET only) ─────────────────────────────────────────────────────────
const timings = [];
async function get(path, { timeoutMs = 60_000, absolute = false } = {}) {
  const url = absolute ? `${ORIGIN}${path}` : `${BASE}${path}`;
  const t0 = performance.now();
  try {
    const res = await fetch(url, { method: 'GET', headers: { accept: 'application/json' }, credentials: 'omit', signal: AbortSignal.timeout(timeoutMs) });
    const text = await res.text();
    const ms = Math.round(performance.now() - t0);
    timings.push({ path, status: res.status, ms });
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: res.status, ms, body, bytes: text.length, requestId: res.headers.get('x-request-id') };
  } catch (e) {
    const ms = Math.round(performance.now() - t0);
    timings.push({ path, status: 'timeout/error', ms });
    return { status: 0, ms, body: null, error: e.name === 'TimeoutError' ? 'timeout' : e.message };
  }
}
const all = async (path) => {
  const r = await get(`${path}${path.includes('?') ? '&' : '?'}pageSize=100`);
  return { ...r, items: r.body?.data?.items ?? [], total: r.body?.data?.total };
};

// ── Results ─────────────────────────────────────────────────────────────────
const results = [];
const record = (area, check, status, detail, extra = {}) => results.push({ area, check, status, detail, ...extra });
const issues = [];
const issue = (x) => issues.push(x);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const DAY = 86_400_000;
const dayDiff = (a, b) => Math.round((Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / DAY);

// ── 1. Connectivity, cold start, health ─────────────────────────────────────
const warm = await get('/health', { timeoutMs: 150_000 });
const warm2 = await get('/health');
const ready = await get('/health/ready');
record('Backend', 'Connectivity and cold start', warm.status === 200 ? 'PASS' : 'FAIL', `first /health ${warm.status} in ${warm.ms} ms; second ${warm2.status} in ${warm2.ms} ms`);
record('Backend', 'API health', warm2.body?.data?.status === 'ok' ? 'PASS' : 'FAIL', `status=${warm2.body?.data?.status} version=${warm2.body?.data?.version}`);
record('Backend', 'Database health', ready.body?.data?.checks?.database === 'ok' ? 'PASS' : 'FAIL', `checks.database=${ready.body?.data?.checks?.database}`);

// ── 2. OpenAPI contract ─────────────────────────────────────────────────────
const live = await get('/api/docs/openapi.json', { absolute: true });
const ops = (d) => new Set(Object.entries(d?.paths ?? {}).flatMap(([p, o]) => Object.keys(o).filter((m) => /^(get|post|put|patch|delete)$/.test(m)).map((m) => `${m.toUpperCase()} ${p}`)));
const liveOps = ops(live.body);
const repoOps = ops(repoOpenapi);
const onlyLive = [...liveOps].filter((x) => !repoOps.has(x));
const onlyRepo = [...repoOps].filter((x) => !liveOps.has(x));
const sameDoc = eq(live.body, repoOpenapi);
record('Backend', 'OpenAPI available', live.status === 200 ? 'PASS' : 'FAIL', `${live.status}, ${live.bytes} bytes, ${liveOps.size} operations, version ${live.body?.info?.version}`);
record('Backend', 'Live contract matches the repository openapi.json', sameDoc ? 'PASS' : onlyLive.length || onlyRepo.length ? 'FAIL' : 'PARTIAL',
  sameDoc ? `identical documents (${repoOps.size} operations)` : `operations only live: ${onlyLive.length}, only in repo: ${onlyRepo.length}; documents differ in detail`, { onlyLive, onlyRepo });

// Minimal OpenAPI (3.0) response validator for the endpoints we read.
const schemas = (live.body ?? repoOpenapi).components.schemas;
const resolve = (s) => (s?.$ref ? schemas[s.$ref.split('/').pop()] : s);
function validate(value, schema, path = '$', out = []) {
  schema = resolve(schema);
  if (!schema) return out;
  if (value === null) {
    if (!schema.nullable && schema.type) out.push(`${path}: null not allowed`);
    return out;
  }
  if (schema.allOf) for (const s of schema.allOf) validate(value, s, path, out);
  if (schema.oneOf || schema.anyOf) {
    const opts = schema.oneOf ?? schema.anyOf;
    if (!opts.some((s) => validate(value, s, path, []).length === 0)) out.push(`${path}: matches none of ${opts.length} alternatives`);
    return out;
  }
  if (schema.enum && !schema.enum.includes(value)) out.push(`${path}: ${JSON.stringify(value)} not in enum`);
  const t = schema.type;
  if (t === 'object' || schema.properties) {
    if (typeof value !== 'object' || Array.isArray(value)) return out.push(`${path}: expected object`), out;
    for (const r of schema.required ?? []) if (!(r in value)) out.push(`${path}.${r}: required property missing`);
    for (const [k, s] of Object.entries(schema.properties ?? {})) if (k in value) validate(value[k], s, `${path}.${k}`, out);
  } else if (t === 'array') {
    if (!Array.isArray(value)) return out.push(`${path}: expected array`), out;
    value.slice(0, 50).forEach((v, i) => validate(v, schema.items, `${path}[${i}]`, out));
  } else if (t === 'string' && typeof value !== 'string') out.push(`${path}: expected string`);
  else if (t === 'integer' && !Number.isInteger(value)) out.push(`${path}: expected integer`);
  else if (t === 'number' && typeof value !== 'number') out.push(`${path}: expected number`);
  else if (t === 'boolean' && typeof value !== 'boolean') out.push(`${path}: expected boolean`);
  return out;
}
const contract = [];
function checkContract(template, r) {
  const op = (live.body ?? repoOpenapi).paths[template]?.get;
  const resp = op?.responses?.[String(r.status)];
  const schema = resp?.content?.['application/json']?.schema;
  const problems = !op ? ['not a documented GET'] : !resp ? [`status ${r.status} not documented`] : schema ? validate(r.body, schema) : [];
  contract.push({ template, status: r.status, ok: problems.length === 0, problems: problems.slice(0, 5) });
  return problems;
}
const envelopeOk = (b) => b && typeof b.success === 'boolean' && 'message' in b && (b.success ? 'data' in b : typeof b.error?.code === 'string');

// ── 3. Organisations ────────────────────────────────────────────────────────
const orgs = await all('/orgs');
checkContract('/orgs', orgs);
const expOrgs = S.Organization;
const liveOrgIds = orgs.items.map((o) => o.id).sort();
const orgFieldDiffs = [];
for (const e of expOrgs) {
  const o = orgs.items.find((x) => x.id === e.id);
  if (!o) continue;
  for (const f of ['name', 'tagline', 'industry', 'district', 'description', 'website', 'size', 'verified', 'logoColor', 'logoGlyph', 'headquarters'])
    if (f in o && !eq(o[f], e[f])) orgFieldDiffs.push(`${e.id}.${f}`);
  for (const f of ['values', 'benefits', 'workArrangements', 'culture']) if (f in o && !eq(o[f], e[f])) orgFieldDiffs.push(`${e.id}.${f}`);
}
record('Organisations', 'Organisation directory: ids, names, descriptions, districts', orgs.total === 9 && eq(liveOrgIds, expOrgs.map((o) => o.id).sort()) && !orgFieldDiffs.length ? 'PASS' : 'FAIL',
  `total ${orgs.total} (expected 9); ids ${eq(liveOrgIds, expOrgs.map((o) => o.id).sort()) ? 'all match' : 'differ'}; field differences: ${orgFieldDiffs.join(', ') || 'none'}`, { expected: 9, observed: orgs.total, endpoint: 'GET /orgs', role: 'public' });
const publishedByOrg = (id) => S.Job.filter((j) => j.organizationId === id && j.status === 'published').length;
const profileProblems = [];
for (const e of expOrgs) {
  const r = await get(`/orgs/${e.id}`);
  if (e.id === 'kestrel-systems') checkContract('/orgs/{orgId}', r);
  const v = r.body?.data?.vacancies?.length;
  if (r.status !== 200 || r.body?.data?.profile?.name !== e.name || v !== publishedByOrg(e.id)) profileProblems.push(`${e.id}: ${r.status}, name ${r.body?.data?.profile?.name === e.name ? 'ok' : 'differs'}, vacancies ${v} (expected ${publishedByOrg(e.id)})`);
}
record('Organisations', 'Public organisation profiles (all 9) with published vacancies', profileProblems.length ? 'FAIL' : 'PASS', profileProblems.join('; ') || 'all 9 profiles and vacancy counts match', { endpoint: 'GET /orgs/{orgId}', role: 'public' });

// ── 4. Vacancies ────────────────────────────────────────────────────────────
const jobs = await all('/jobs');
checkContract('/jobs', jobs);
const jobDiffs = [];
const shifts = new Set();
for (const e of S.Job) {
  const j = jobs.items.find((x) => x.id === e.id);
  if (!j) {
    jobDiffs.push(`${e.id} missing`);
    continue;
  }
  for (const f of ['organizationId', 'title', 'department', 'district', 'location', 'workMode', 'employmentType', 'level', 'minYears', 'salaryMin', 'salaryMax', 'skills', 'requiredQualifications', 'description', 'responsibilities', 'status'])
    if (!eq(j[f], e[f])) jobDiffs.push(`${e.id}.${f}`);
  shifts.add(`${dayDiff(j.postedOn, e.postedOn)}/${dayDiff(j.closesOn, e.closesOn)}`);
}
const unexpectedJobs = jobs.items.filter((j) => !S.Job.some((e) => e.id === j.id)).map((j) => j.id);
const [shiftPosted] = [...shifts].map((s) => Number(s.split('/')[0]));
const anchorObserved = new Date(Date.parse(`${seed.meta.dates.mockToday}T00:00:00Z`) + shiftPosted * DAY).toISOString().slice(0, 10);
const todayUtc = new Date().toISOString().slice(0, 10);
const expiredJobs = jobs.items.filter((j) => j.closesOn < todayUtc).length;
record('Vacancies', 'Published vacancies: ids, titles, organisations, districts, salaries, skills, status', jobs.total === 32 && !jobDiffs.length && !unexpectedJobs.length ? 'PASS' : 'FAIL',
  `total ${jobs.total} (expected 32); field differences: ${jobDiffs.slice(0, 10).join(', ') || 'none'}; unexpected: ${unexpectedJobs.join(', ') || 'none'}`, { expected: 32, observed: jobs.total, endpoint: 'GET /jobs', role: 'public' });
record('Vacancies', 'Execution anchor date applied consistently', shifts.size === 1 ? 'PASS' : 'FAIL',
  `every postedOn/closesOn moved by the same ${[...shifts].join(', ')} days → anchor ${anchorObserved}; ${expiredJobs} vacancies already closed today (${todayUtc}); earliest closesOn ${jobs.items.map((j) => j.closesOn).sort()[0]}`);
const kj = await all('/jobs?organizationId=kestrel-systems');
record('Vacancies', 'Organisation filter', kj.total === S.Job.filter((j) => j.organizationId === 'kestrel-systems').length ? 'PASS' : 'FAIL', `kestrel-systems total ${kj.total} (expected 9)`, { endpoint: 'GET /jobs?organizationId=kestrel-systems', role: 'public' });
const oneJob = await get('/jobs/job-k-backend');
checkContract('/jobs/{jobId}', oneJob);
record('Vacancies', 'Single vacancy', oneJob.body?.data?.organizationId === 'kestrel-systems' && oneJob.body?.data?.status === 'published' ? 'PASS' : 'FAIL', `${oneJob.status}, organizationId=${oneJob.body?.data?.organizationId}`);

// ── 5. Events ───────────────────────────────────────────────────────────────
const events = await all('/social/events');
checkContract('/social/events', events);
const evDiffs = [];
for (const e of S.CityEvent) {
  const x = events.items.find((y) => y.id === e.id);
  if (!x) {
    evDiffs.push(`${e.id} not listed`);
    continue;
  }
  for (const f of ['title', 'kind', 'district', 'venue', 'host', 'description', 'capacity', 'tags']) if (!eq(x[f], e[f])) evDiffs.push(`${e.id}.${f}`);
  if ((x.hostOrganizationId ?? null) !== e.hostOrganizationId) evDiffs.push(`${e.id}.hostOrganizationId`);
  if ((x.communityId ?? null) !== e.communityId) evDiffs.push(`${e.id}.communityId`);
  if (dayDiff(x.start, e.start) !== shiftPosted) evDiffs.push(`${e.id}: start shifted ${dayDiff(x.start, e.start)} days, vacancies ${shiftPosted}`);
  if (x.attendeeCount !== 0) evDiffs.push(`${e.id}: attendeeCount ${x.attendeeCount}`);
}
record('Events', 'City events: ids, titles, hosts, venues, communities, dates', events.total === 8 && !evDiffs.length ? 'PASS' : 'FAIL', `total ${events.total} (expected 8); differences: ${evDiffs.join(', ') || 'none'}; last ends ${events.items.map((e) => e.end).sort().at(-1)}`, { expected: 8, observed: events.total, endpoint: 'GET /social/events', role: 'public' });
const ev1 = await get('/social/events/evt-tech-fair');
checkContract('/social/events/{eventId}', ev1);

// ── 6. Communities and posts ────────────────────────────────────────────────
const comms = await all('/social/communities');
checkContract('/social/communities', comms);
const commDiffs = [];
const memberCounts = {};
const postDiffs = [];
for (const e of S.Community) {
  const x = comms.items.find((y) => y.id === e.id);
  if (!x) {
    commDiffs.push(`${e.id} missing`);
    continue;
  }
  for (const f of ['name', 'description', 'topic', 'district']) if (!eq(x[f], e[f])) commDiffs.push(`${e.id}.${f}`);
  const detail = await get(`/social/communities/${e.id}`);
  if (e.id === 'com-builders') checkContract('/social/communities/{communityId}', detail);
  memberCounts[e.id] = detail.body?.data?.members;
  const posts = await all(`/social/communities/${e.id}/posts`);
  if (e.id === 'com-builders') checkContract('/social/communities/{communityId}/posts', posts);
  const want = S.CommunityPost.filter((p) => p.communityId === e.id);
  for (const p of want) {
    const lp = posts.items.find((y) => y.id === p.id);
    if (!lp) postDiffs.push(`${p.id} missing`);
    else if (lp.text !== p.text || lp.author !== p.authorName) postDiffs.push(`${p.id} differs`);
  }
  for (const lp of posts.items) if (!want.some((p) => p.id === lp.id)) postDiffs.push(`unexpected post ${lp.id}`);
}
const expMembers = Object.fromEntries(S.Community.map((c) => [c.id, S.CommunityMember.filter((m) => m.communityId === c.id).length]));
const bMembers = Object.fromEntries(backendSeed.communities.map((c, i) => [c.id, new Set(c.posts.map((p) => p.author)).size + (i < 2 ? 1 : 0)]));
record('Communities', 'Communities: ids, names, topics, districts', comms.total === 6 && !commDiffs.length ? 'PASS' : 'FAIL', `total ${comms.total} (expected 6); differences: ${commDiffs.join(', ') || 'none'}`, { expected: 6, observed: comms.total, endpoint: 'GET /social/communities', role: 'public' });
record('Communities', 'Community posts: ids, authors (display), text', !postDiffs.length ? 'PASS' : 'FAIL', `${S.CommunityPost.length} expected; differences: ${postDiffs.join(', ') || 'none'}`, { expected: S.CommunityPost.length, endpoint: 'GET /social/communities/{id}/posts', role: 'public' });
const membersMatchApproved = eq(memberCounts, expMembers);
const membersMatchBackend = eq(memberCounts, bMembers);
record('Communities', 'Community member counts (identifies which seed ran)', membersMatchApproved ? 'PASS' : 'FAIL',
  `observed ${JSON.stringify(memberCounts)}; approved package ${JSON.stringify(expMembers)}; backend db:seed ${JSON.stringify(bMembers)} → ${membersMatchApproved ? 'approved package' : membersMatchBackend ? 'matches the backend db:seed, not the approved package' : 'matches neither'}`);

// ── 7. City ─────────────────────────────────────────────────────────────────
const world = await get('/city/world');
checkContract('/city/world', world);
const hqs = world.body?.data?.hqs ?? [];
const buildingOrgs = [...new Set(D.BUILDINGS.filter((b) => b.organizationId).map((b) => b.organizationId))].sort();
const hqIds = hqs.map((h) => h.organization.id).sort();
const districts = new Set(D.DISTRICT_IDS);
const badDistricts = hqs.filter((h) => !districts.has(h.organization.district)).map((h) => h.organization.id);
const wrongDistrict = hqs.filter((h) => {
  const b = D.BUILDINGS.find((x) => x.organizationId === h.organization.id);
  return b && b.district !== h.organization.district;
}).map((h) => `${h.organization.id} (API ${h.organization.district}, building ${D.BUILDINGS.find((x) => x.organizationId === h.organization.id).district})`);
record('City', 'World HQs match the frontend HQ buildings by organisation id', eq(hqIds, buildingOrgs) && !badDistricts.length && !wrongDistrict.length ? 'PASS' : 'FAIL',
  `${hqs.length} HQs; building organisation ids ${eq(hqIds, buildingOrgs) ? 'all 9 match' : `differ: API ${hqIds.join(',')} vs buildings ${buildingOrgs.join(',')}`}; invalid districts: ${badDistricts.join(', ') || 'none'}; district differs from building: ${wrongDistrict.join(', ') || 'none'}`, { expected: 9, observed: hqs.length, endpoint: 'GET /city/world', role: 'public' });
const expJobCounts = {};
// Baseline dates are the package's own anchor; apply the observed execution shift before comparing with today.
const anchored = (d) => new Date(Date.parse(`${d}T00:00:00Z`) + shiftPosted * DAY).toISOString().slice(0, 10);
for (const j of S.Job) if (j.status === 'published' && anchored(j.closesOn) >= todayUtc) expJobCounts[j.district] = (expJobCounts[j.district] ?? 0) + 1;
const liveJobCounts = world.body?.data?.jobCounts ?? {};
const sortObj = (o) => Object.fromEntries(Object.entries(o).sort());
record('City', 'World job counts per district', eq(sortObj(liveJobCounts), sortObj(Object.fromEntries(Object.entries(expJobCounts)))) ? 'PASS' : 'FAIL', `live ${JSON.stringify(sortObj(liveJobCounts))}; expected ${JSON.stringify(sortObj(expJobCounts))}`);
record('City', 'World events', (world.body?.data?.events?.length ?? 0) === events.total ? 'PASS' : 'FAIL', `${world.body?.data?.events?.length} (same as /social/events: ${events.total})`);

const PUBLIC_HQ_KEYS = { organization: true, vacancies: true, departments: true, directory: true, announcements: true };
const hqProblems = [];
const hqLeaks = [];
const hqSummary = {};
for (const o of expOrgs) {
  const r = await get(`/city/hq/${o.id}`);
  if (o.id === 'kestrel-systems') checkContract('/city/hq/{orgId}', r);
  const h = r.body?.data;
  const expDeps = S.Department.filter((d) => d.organizationId === o.id).map((d) => d.name).sort();
  const expDir = S.Employee.filter((e) => e.organizationId === o.id && e.publicDirectory && e.status !== 'exited').map((e) => e.name).sort();
  const expAnn = S.Announcement.filter((a) => a.organizationId === o.id && a.audience === 'public-hq').map((a) => a.id).sort();
  const liveDir = (h?.directory ?? []).map((d) => d.name).sort();
  hqSummary[o.id] = { vacancies: h?.vacancies?.length, departments: h?.departments?.length, directory: liveDir.length, announcements: h?.announcements?.length };
  if (r.status !== 200) hqProblems.push(`${o.id}: ${r.status}`);
  if (h?.organization?.id !== o.id || h?.organization?.name !== o.name) hqProblems.push(`${o.id}: organisation reference differs`);
  if (h?.vacancies?.length !== publishedByOrg(o.id)) hqProblems.push(`${o.id}: vacancies ${h?.vacancies?.length} vs ${publishedByOrg(o.id)}`);
  if (!eq([...(h?.departments ?? [])].sort(), expDeps)) hqProblems.push(`${o.id}: departments differ`);
  if (!eq(liveDir, expDir)) hqProblems.push(`${o.id}: directory differs (${liveDir.filter((n) => !expDir.includes(n)).join(', ') || '-'} unexpected; ${expDir.filter((n) => !liveDir.includes(n)).join(', ') || '-'} missing)`);
  if (!eq((h?.announcements ?? []).map((a) => a.id).sort(), expAnn)) hqProblems.push(`${o.id}: announcements differ`);
  for (const k of Object.keys(h ?? {})) if (!PUBLIC_HQ_KEYS[k]) hqLeaks.push(`${o.id}: unexpected key ${k}`);
  for (const d of h?.directory ?? []) for (const k of Object.keys(d)) if (!['name', 'title', 'department'].includes(k)) hqLeaks.push(`${o.id}: directory field ${k}`);
  for (const k of Object.keys(h?.organization ?? {})) if (/email|tier|workflow|checklist|leave|member|salary|bank/i.test(k)) hqLeaks.push(`${o.id}: organisation field ${k}`);
}
record('City', 'HQ projections (all 9): organisation, vacancies, departments, public directory, public announcements', hqProblems.length ? 'FAIL' : 'PASS', hqProblems.join('; ') || 'all match', { endpoint: 'GET /city/hq/{orgId}', role: 'public', summary: hqSummary });
record('City', 'HQ payloads are public-safe (no private fields)', hqLeaks.length ? 'FAIL' : 'PASS', hqLeaks.join('; ') || 'only organisation, vacancies, departments, directory (name/title/department) and announcements');
const me = await get('/city/me');
record('City', 'City identity when signed out', me.status === 200 && me.body?.data === null ? 'PASS' : 'FAIL', `${me.status}, data=${JSON.stringify(me.body?.data)}`);
const markets = await get('/city/markets');
record('City', 'Markets billboard', markets.status === 200 ? 'PASS' : markets.status === 503 ? 'NOT VERIFIED' : 'FAIL', `${markets.status} ${markets.body?.error?.code ?? ''} "${markets.body?.message ?? ''}" (provider configuration; not seed data)`);
const games = await get('/games');
const gameIds = (games.body?.games ?? []).map((g) => `${g.id}:${g.availability}`);
record('City', 'Games availability (bare shape the city reads)', games.status === 200 && gameIds.length === 5 && gameIds.every((g) => g.endsWith('coming-soon')) && !('success' in (games.body ?? {})) ? 'PASS' : 'FAIL', gameIds.join(', '));

// ── 8. Envelope, errors, unauthenticated access ─────────────────────────────
const notFound = await get('/jobs/does-not-exist-0b');
const hqNotFound = await get('/city/hq/does-not-exist-0b');
const unauth = await get('/me/profile');
const unauthOrg = await get('/orgs/kestrel-systems/workspace');
const unauthCareer = await get('/career/missions');
const envelopeProblems = [];
for (const [name, r] of Object.entries({ health: warm2, orgs, jobs, events, world, notFound, hqNotFound, unauth })) if (!envelopeOk(r.body)) envelopeProblems.push(name);
record('Contract', 'Response envelope { success, data | error, message } on success and error', envelopeProblems.length ? 'FAIL' : 'PASS', envelopeProblems.join(', ') || 'consistent; /games is bare by design');
record('Contract', 'Unknown records return 404 NOT_FOUND', notFound.status === 404 && notFound.body?.error?.code === 'NOT_FOUND' && hqNotFound.status === 404 ? 'PASS' : 'FAIL', `/jobs/{unknown} ${notFound.status} ${notFound.body?.error?.code}; /city/hq/{unknown} ${hqNotFound.status} ${hqNotFound.body?.error?.code}`);
record('Permissions', 'Signed-out requests to protected resources are rejected', [unauth, unauthOrg, unauthCareer].every((r) => r.status === 401 && r.body?.error?.code === 'UNAUTHENTICATED') ? 'PASS' : 'FAIL',
  `/me/profile ${unauth.status}, /orgs/kestrel-systems/workspace ${unauthOrg.status}, /career/missions ${unauthCareer.status}`);
const contractFails = contract.filter((c) => !c.ok);
record('Contract', `Responses match the OpenAPI response schemas (${contract.length} endpoints sampled)`, contractFails.length ? 'FAIL' : 'PASS', contractFails.map((c) => `${c.template}: ${c.problems.join('; ')}`).join(' | ') || 'all sampled responses valid');

// ── 9. The 87-request checklist: inspect and classify every request ─────────
// Public GETs are evaluated from the responses above. Everything else needs a signed-in test
// account (BLOCKED until credentials are provided) or would write to the database (SKIPPED).
const checklistMd = readFileSync(OUTPUT.apiChecklist, 'utf8');
const rows = [];
let section = '';
for (const line of checklistMd.split('\n')) {
  const h = line.match(/^## (.+)$/);
  if (h) section = h[1];
  const m = line.match(/^\| ☐ \| (.*?) \| `(GET|POST|PUT|PATCH|DELETE) ([^`]+)` \| (.*) \|$/);
  if (m) rows.push({ section, as: m[1], method: m[2], path: m[3], expected: m[4] });
}
const hq = (id) => hqSummary[id] ?? {};
const expHq = (id) => ({
  vacancies: publishedByOrg(id),
  departments: S.Department.filter((d) => d.organizationId === id).length,
  directory: S.Employee.filter((e) => e.organizationId === id && e.publicDirectory && e.status !== 'exited').length,
  announcements: S.Announcement.filter((a) => a.organizationId === id && a.audience === 'public-hq').length,
});
const publicEval = {
  'GET /health': [warm2.body?.data?.status === 'ok', `status ${warm2.body?.data?.status}`],
  'GET /health/ready': [ready.body?.data?.checks?.database === 'ok', `database ${ready.body?.data?.checks?.database}`],
  'GET /orgs': [orgs.total === 9, `total ${orgs.total}`],
  'GET /orgs/kestrel-systems': [!profileProblems.some((p) => p.startsWith('kestrel')), 'name and 9 vacancies match'],
  'GET /jobs': [jobs.total === 32, `total ${jobs.total}`],
  'GET /jobs?organizationId=kestrel-systems': [kj.total === 9, `total ${kj.total}`],
  'GET /jobs/job-k-backend': [oneJob.body?.data?.organizationId === 'kestrel-systems' && oneJob.body?.data?.status === 'published', `${oneJob.status}`],
  'GET /city/world': [hqs.length === 9 && Object.values(liveJobCounts).reduce((a, b) => a + b, 0) === 32 && world.body?.data?.events?.length === 8, `hqs ${hqs.length}, jobCounts sum ${Object.values(liveJobCounts).reduce((a, b) => a + b, 0)}, events ${world.body?.data?.events?.length}`],
  'GET /city/hq/kestrel-systems': [eq(hq('kestrel-systems'), expHq('kestrel-systems')), JSON.stringify(hq('kestrel-systems'))],
  'GET /city/hq/amberline-health': [eq(hq('amberline-health'), expHq('amberline-health')), JSON.stringify(hq('amberline-health'))],
  'GET /city/hq/saffron-salt': [eq(hq('saffron-salt'), expHq('saffron-salt')), JSON.stringify(hq('saffron-salt'))],
  'GET /social/events': [events.total === 8, `total ${events.total}`],
  'GET /social/communities': [comms.total === 6, `total ${comms.total}`],
  'GET /social/communities/com-builders/posts': [S.CommunityPost.filter((p) => p.communityId === 'com-builders').length === 2 && !postDiffs.some((p) => p.includes('com-builders')), '2 posts, ids and text match'],
  'GET /games': [gameIds.length === 5 && gameIds.every((g) => g.endsWith('coming-soon')), gameIds.length + ' games coming-soon'],
};
const checklistResults = rows.map((r, i) => {
  const key = `${r.method} ${r.path}`;
  const base = { n: i + 1, section: r.section.split('.')[0], as: r.as.replace(/`/g, ''), request: key };
  if (r.as === 'anyone' && publicEval[key]) return { ...base, kind: 'public read', status: publicEval[key][0] ? 'PASS' : 'FAIL', observed: publicEval[key][1] };
  if (r.as === 'not signed in') return { ...base, kind: 'public read', status: unauth.status === 401 ? 'PASS' : 'FAIL', observed: `${unauth.status} ${unauth.body?.error?.code}` };
  if (r.method === 'PUT' && r.path === '/auth/session/active-organization')
    return { ...base, kind: 'writes User.activeOrganizationId', status: 'SKIPPED', observed: 'Switching organisation persists on the user record; needs separate authorisation' };
  if (r.method === 'POST' && r.path === '/auth/login')
    return { ...base, kind: 'failed sign-in (increments failedLoginCount)', status: 'SKIPPED', observed: 'A deliberately failed login writes to the account (lockout counter); needs separate authorisation' };
  return { ...base, kind: r.method === 'GET' ? 'authenticated read' : 'other', status: 'BLOCKED', observed: 'needs a signed-in test account (credentials not provided)' };
});

// ── Timing summary ──────────────────────────────────────────────────────────
const warmTimes = timings.slice(1).filter((t) => typeof t.status === 'number').map((t) => t.ms).sort((a, b) => a - b);
const pct = (q) => warmTimes[Math.min(warmTimes.length - 1, Math.floor(q * warmTimes.length))];
const out = {
  generatedAt: new Date().toISOString(),
  api: BASE,
  phase: 'public (GET only)',
  coldStartMs: warm.ms,
  warmTimings: { requests: warmTimes.length, p50: pct(0.5), p90: pct(0.9), max: warmTimes.at(-1) },
  anchorObserved,
  seedFingerprint: membersMatchApproved ? 'approved package' : membersMatchBackend ? 'backend db:seed (backend/api/src/seed/seed.ts)' : 'unknown',
  results,
  checklist: checklistResults,
  contract,
  hqSummary,
  memberCounts,
  issues,
};
writeFileSync(join(PACKAGE_DIR, 'live-verification-results.json'), JSON.stringify(out, null, 2) + '\n');
for (const r of results) console.log(`${r.status.padEnd(12)} ${r.area.padEnd(14)} ${r.check} :: ${r.detail}`);
const tally = checklistResults.reduce((a, r) => ((a[r.status] = (a[r.status] ?? 0) + 1), a), {});
console.log(`\nchecklist: ${checklistResults.length} requests → ${JSON.stringify(tally)}`);
for (const r of checklistResults.filter((x) => x.status === 'FAIL')) console.log(`  checklist FAIL #${r.n} ${r.request}: ${r.observed}`);
console.log(`\ncold start ${warm.ms} ms; warm p50 ${pct(0.5)} ms, p90 ${pct(0.9)} ms, max ${warmTimes.at(-1)} ms over ${warmTimes.length} requests; seed fingerprint: ${out.seedFingerprint}`);
