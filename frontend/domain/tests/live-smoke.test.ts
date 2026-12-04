/**
 * Opt-in, read-only live smoke test of the integration foundation against a
 * deployed backend. Skipped unless GROOVELI_LIVE_API is set, e.g.
 *
 *   GROOVELI_LIVE_API=https://grooveli-city.onrender.com/api/v1 \
 *     pnpm --filter @grooveli/frontend-domain exec vitest run tests/live-smoke.test.ts
 *
 * Bounded: one GET per representative operation (plus one warm-up), public
 * endpoints only, no credentials, no state changes. Assertions avoid seeded
 * record IDs: the organisation under test is taken from the live job list.
 */
import { describe, expect, it } from 'vitest';
import { ApiError, createApiClient, createApiServices } from '../src/api';

const base = process.env.GROOVELI_LIVE_API;
const live = describe.skipIf(!base);

live('live API smoke (read-only)', () => {
  const client = createApiClient({ baseUrl: base ?? '/api/v1', timeoutMs: 90_000, clientName: 'smoke' });
  const services = createApiServices(client);
  const results: Record<string, unknown> = {};

  it('wakes the server (health)', async () => {
    const t = Date.now();
    const health = await client.get('/health');
    results.health = { ms: Date.now() - t, health };
    expect(health).toBeTruthy();
  }, 120_000);

  it('public collection: GET /jobs (enveloped, paginated)', async () => {
    const page = await services.catalog.listJobs({ page: 1, pageSize: 5 });
    results.jobs = { total: page.total, items: page.items.length, hasNextPage: page.hasNextPage, statuses: [...new Set(page.items.map((j) => j.status))] };
    expect(page.items.length).toBeGreaterThan(0);
    expect(page.items.every((j) => j.status === 'published')).toBe(true);
    expect(page.page).toBe(1);

    const orgId = page.items[0]!.organizationId;
    const org = await services.catalog.getOrganization(orgId);
    results.organization = { id: org.profile.id, vacancies: org.vacancies.length };
    expect(org.profile.id).toBe(orgId);
    expect(Array.isArray(org.vacancies)).toBe(true);
  }, 120_000);

  it('city world: GET /city/world', async () => {
    const world = await services.city.getWorld();
    results.cityWorld = { hqs: world.hqs.length, events: world.events.length, districtsWithJobs: Object.keys(world.jobCounts).length };
    expect(world.hqs.length).toBeGreaterThan(0);
    const json = JSON.stringify(world);
    for (const k of ['"email"', '"baseMonthly"', '"emergencyContact"', '"fitScore"']) expect(json).not.toContain(k);
  }, 120_000);

  it('bare response: GET /games', async () => {
    const games = await services.games.listGames();
    results.games = games.map((g) => `${g.id}:${g.availability}`);
    expect(Array.isArray(games)).toBe(true);
  }, 120_000);

  it('error handling: unknown job → not-found ApiError; no session → anonymous', async () => {
    const err = (await services.catalog.getJob('integration-probe-missing').catch((e) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.category).toBe('not-found');
    expect(err.requestId).toBeTruthy();
    const session = await services.session.getSession();
    results.errors = { notFound: { status: err.status, code: err.code }, session: session.status };
    expect(session).toEqual({ status: 'anonymous' });
    console.log(JSON.stringify(results, null, 2));
  }, 120_000);
});
