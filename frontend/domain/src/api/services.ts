/**
 * Domain services: the layer feature hooks call. Each service has an API
 * implementation (real backend via ApiClient + adapters) and a mock
 * implementation (deterministic public fixtures). The mode is chosen once by
 * `createServices`; an API failure is never answered with mock data.
 *
 * Step 1 covers the representative read-only operations; later stages add
 * services for their own areas following the same pattern.
 */
import { CITY_EVENTS, PUBLIC_HQS, PUBLIC_JOB_COUNTS } from '../public';
import { JOBS } from '../fixtures/jobs';
import { ORGANIZATIONS } from '../fixtures/orgs';
import type { CityEvent, DistrictId, Job, OrganizationPublicProfile } from '../types';
import { toPublicVacancy, type PublicHqProjection } from '../projections';
import type { ApiClient } from './client';
import { ApiError, safeMessage } from './errors';
import type { DataMode } from './mode';
import { adaptCityEvent, adaptCityWorld, adaptPublicHq, adaptGameList, adaptJob, adaptOrganizationProfile, adaptPage, adaptPublicVacancy, type CityWorldSnapshot, type CityVisitor, adaptCityMe, type GameCatalogueEntry, type PublicOrganizationDetail } from './adapters';
import { adaptSession, sessionFromError, type SessionState } from './session';
import type { CallOptions, Paginated, QueryParams, Operation } from './types';

export type JobSearch = NonNullable<QueryParams<Operation<'/jobs', 'get'>>>;
export type OrganizationSearch = NonNullable<QueryParams<Operation<'/orgs', 'get'>>>;
export type EventSearch = NonNullable<QueryParams<Operation<'/social/events', 'get'>>>;
type Call = Pick<CallOptions, 'signal' | 'timeoutMs'>;

export interface CatalogService {
  listJobs(search?: JobSearch, opts?: Call): Promise<Paginated<Job>>;
  getJob(jobId: string, opts?: Call): Promise<Job>;
  getOrganization(organizationId: string, opts?: Call): Promise<PublicOrganizationDetail>;
  listOrganizations(search?: OrganizationSearch, opts?: Call): Promise<Paginated<OrganizationPublicProfile>>;
  /** Public social events (landing page, social hub). */
  listEvents(search?: EventSearch, opts?: Call): Promise<Paginated<CityEvent>>;
}

export interface CityService {
  getWorld(opts?: Call): Promise<CityWorldSnapshot>;
  /** Signed-in visitor (public-safe), or null when signed out. Mock mode: always null (the demo bridge is used instead). */
  getMe(opts?: Call): Promise<CityVisitor | null>;
  /** Public HQ projection for one organisation (vacancies, departments, opted-in directory, public announcements). */
  getHq(organizationId: string, opts?: Call): Promise<PublicHqProjection>;
}

export interface GamesCatalogService {
  listGames(opts?: Call): Promise<GameCatalogueEntry[]>;
}

export interface SessionService {
  /** Resolves to `{ status: 'anonymous' }` on 401; other failures reject. */
  getSession(opts?: Call): Promise<SessionState>;
}

export interface FrontendServices {
  readonly mode: DataMode;
  catalog: CatalogService;
  city: CityService;
  games: GamesCatalogService;
  session: SessionService;
}

// ── API implementation ───────────────────────────────────────────────────
export function createApiServices(client: ApiClient): FrontendServices {
  return {
    mode: 'api',
    catalog: {
      async listJobs(search, opts) {
        const page = await client.get('/jobs', { params: { query: search }, ...opts });
        return adaptPage(page, (j) => adaptJob(j, 'GET /jobs'), 'GET /jobs');
      },
      async getJob(jobId, opts) {
        return adaptJob(await client.get('/jobs/{jobId}', { params: { path: { jobId } }, ...opts }), 'GET /jobs/{jobId}');
      },
      async getOrganization(organizationId, opts) {
        const op = 'GET /orgs/{orgId}';
        const d = await client.get('/orgs/{orgId}', { params: { path: { orgId: organizationId } }, ...opts });
        return { profile: adaptOrganizationProfile(d.profile, op), vacancies: d.vacancies.map(adaptPublicVacancy) };
      },
      async listOrganizations(search, opts) {
        const op = 'GET /orgs';
        return adaptPage(await client.get('/orgs', { params: { query: search }, ...opts }), (o) => adaptOrganizationProfile(o, op), op);
      },
      async listEvents(search, opts) {
        const op = 'GET /social/events';
        return adaptPage(await client.get('/social/events', { params: { query: search }, ...opts }), (e) => adaptCityEvent(e, op), op);
      },
    },
    city: {
      async getWorld(opts) {
        return adaptCityWorld(await client.get('/city/world', opts), 'GET /city/world');
      },
      async getMe(opts) {
        return adaptCityMe(await client.get('/city/me', opts), 'GET /city/me');
      },
      async getHq(organizationId, opts) {
        return adaptPublicHq(await client.get('/city/hq/{orgId}', { params: { path: { orgId: organizationId } }, ...opts }), 'GET /city/hq/{orgId}');
      },
    },
    games: {
      async listGames(opts) {
        return adaptGameList(await client.get('/games', opts), 'GET /games');
      },
    },
    session: {
      async getSession(opts) {
        try {
          return adaptSession(await client.get('/auth/session', opts));
        } catch (e) {
          return sessionFromError(e);
        }
      },
    },
  };
}

// ── Mock implementation (synthetic public fixtures only) ─────────────────
export interface MockServiceOptions {
  /** Simulated latency so loading states are exercised (0 in tests). */
  latencyMs?: number;
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abortError = () => new ApiError({ category: 'aborted', message: safeMessage('aborted'), operation: 'mock' });
    if (signal?.aborted) return reject(abortError());
    if (ms <= 0) return resolve();
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(abortError());
      },
      { once: true },
    );
  });
}

const notFound = (operation: string) => new ApiError({ category: 'not-found', message: safeMessage('not-found'), operation, status: 404, code: 'NOT_FOUND' });

function searchJobs(search: JobSearch = {}): Job[] {
  const q = search.q?.trim().toLowerCase();
  let jobs = JOBS.filter((j) => j.status === 'published');
  if (q) jobs = jobs.filter((j) => `${j.title} ${j.department} ${j.skills.join(' ')}`.toLowerCase().includes(q));
  if (search.district) jobs = jobs.filter((j) => j.district === search.district);
  if (search.organizationId) jobs = jobs.filter((j) => j.organizationId === search.organizationId);
  if (search.workMode) jobs = jobs.filter((j) => j.workMode === search.workMode);
  if (search.employmentType) jobs = jobs.filter((j) => j.employmentType === search.employmentType);
  if (search.level) jobs = jobs.filter((j) => j.level === search.level);
  if (search.minSalary !== undefined) jobs = jobs.filter((j) => j.salaryMax >= search.minSalary!);
  return [...jobs].sort((a, b) => b.postedOn.localeCompare(a.postedOn) || a.id.localeCompare(b.id));
}

export function createMockServices(options: MockServiceOptions = {}): FrontendServices {
  const latency = options.latencyMs ?? 0;
  const copy = <T>(v: T): T => structuredClone(v);
  return {
    mode: 'mock',
    catalog: {
      async listJobs(search = {}, opts) {
        await delay(latency, opts?.signal);
        const all = searchJobs(search);
        const page = search.page ?? 1;
        const pageSize = search.pageSize ?? 20;
        return adaptPage({ items: all.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total: all.length }, (j) => copy(j), 'mock GET /jobs');
      },
      async getJob(jobId, opts) {
        await delay(latency, opts?.signal);
        const job = JOBS.find((j) => j.id === jobId && j.status === 'published');
        if (!job) throw notFound('GET /jobs/{jobId}');
        return copy(job);
      },
      async getOrganization(organizationId, opts) {
        await delay(latency, opts?.signal);
        const profile = ORGANIZATIONS.find((o) => o.id === organizationId);
        if (!profile) throw notFound('GET /orgs/{orgId}');
        const vacancies = JOBS.filter((j) => j.organizationId === organizationId && j.status === 'published').map(toPublicVacancy);
        return copy({ profile, vacancies });
      },
      async listOrganizations(search = {}, opts) {
        await delay(latency, opts?.signal);
        const q = search.q?.trim().toLowerCase();
        const all = ORGANIZATIONS.filter((o) => (!q || `${o.name} ${o.industry}`.toLowerCase().includes(q)) && (!search.district || o.district === search.district) && (!search.industry || o.industry === search.industry));
        const page = search.page ?? 1;
        const pageSize = search.pageSize ?? 20;
        return adaptPage({ items: all.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total: all.length }, (o) => copy(o), 'mock GET /orgs');
      },
      async listEvents(search = {}, opts) {
        await delay(latency, opts?.signal);
        const all = CITY_EVENTS.filter((e) => (!search.district || e.district === search.district) && (!search.kind || e.kind === search.kind) && (!search.from || e.start.slice(0, 10) >= search.from)).sort((a, b) => a.start.localeCompare(b.start));
        const page = search.page ?? 1;
        const pageSize = search.pageSize ?? 20;
        return adaptPage({ items: all.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total: all.length }, (e) => copy(e), 'mock GET /social/events');
      },
    },
    city: {
      async getWorld(opts) {
        await delay(latency, opts?.signal);
        return copy({ hqs: PUBLIC_HQS, events: CITY_EVENTS, jobCounts: PUBLIC_JOB_COUNTS as Partial<Record<DistrictId, number>> });
      },
      async getMe(opts) {
        await delay(latency, opts?.signal);
        return null;
      },
      async getHq(organizationId, opts) {
        await delay(latency, opts?.signal);
        const hq = PUBLIC_HQS.find((h) => h.organization.id === organizationId);
        if (!hq) throw notFound('GET /city/hq/{orgId}');
        return copy(hq);
      },
    },
    games: {
      async listGames(opts) {
        await delay(latency, opts?.signal);
        // No game is playable yet (docs/GAMES_CONTRACT.md); mirrors UnavailableGamesService.
        return (['chess', 'checkers', 'ludo', 'pool', 'puzzle'] as const).map((id) => ({ id, availability: 'coming-soon' as const }));
      },
    },
    session: {
      async getSession(opts) {
        await delay(latency, opts?.signal);
        // Mock mode keeps its demo-persona session in the web app's demo store; it is not authentication.
        return { status: 'anonymous' };
      },
    },
  };
}

export function createServices(mode: DataMode, deps: { client?: ApiClient; mock?: MockServiceOptions }): FrontendServices {
  if (mode === 'api') {
    if (!deps.client) throw new Error('API mode requires an ApiClient.');
    return createApiServices(deps.client);
  }
  return createMockServices(deps.mock);
}
