/**
 * Query option factories: `{ queryKey, queryFn, staleTime }` objects that
 * either app passes to `useQuery`. Keys come from `queryKeys`, so mode and
 * scope isolation is automatic. The query function forwards TanStack's
 * AbortSignal, so unmounting or `cancelQueries` cancels the HTTP request.
 */
import type { EventSearch, FrontendServices, JobSearch, OrganizationSearch } from './services';
import { queryKeys, STALE_TIME } from './query';

interface QueryFnContext {
  signal: AbortSignal;
}

export const publicQueries = {
  jobs: (services: FrontendServices, search: JobSearch = {}) => ({
    queryKey: queryKeys.public(services.mode, 'jobs', search),
    queryFn: ({ signal }: QueryFnContext) => services.catalog.listJobs(search, { signal }),
    staleTime: STALE_TIME.public,
  }),
  job: (services: FrontendServices, jobId: string) => ({
    queryKey: queryKeys.public(services.mode, 'job', { jobId }),
    queryFn: ({ signal }: QueryFnContext) => services.catalog.getJob(jobId, { signal }),
    staleTime: STALE_TIME.public,
  }),
  organization: (services: FrontendServices, organizationId: string) => ({
    queryKey: queryKeys.public(services.mode, 'organization', { organizationId }),
    queryFn: ({ signal }: QueryFnContext) => services.catalog.getOrganization(organizationId, { signal }),
    staleTime: STALE_TIME.public,
  }),
  organizations: (services: FrontendServices, search: OrganizationSearch = {}) => ({
    queryKey: queryKeys.public(services.mode, 'organizations', search),
    queryFn: ({ signal }: QueryFnContext) => services.catalog.listOrganizations(search, { signal }),
    staleTime: STALE_TIME.public,
  }),
  events: (services: FrontendServices, search: EventSearch = {}) => ({
    queryKey: queryKeys.public(services.mode, 'events', search),
    queryFn: ({ signal }: QueryFnContext) => services.catalog.listEvents(search, { signal }),
    staleTime: STALE_TIME.public,
  }),
  hq: (services: FrontendServices, organizationId: string) => ({
    queryKey: queryKeys.public(services.mode, 'hq', { organizationId }),
    queryFn: ({ signal }: QueryFnContext) => services.city.getHq(organizationId, { signal }),
    staleTime: STALE_TIME.public,
  }),
  cityWorld: (services: FrontendServices) => ({
    queryKey: queryKeys.public(services.mode, 'city-world'),
    queryFn: ({ signal }: QueryFnContext) => services.city.getWorld({ signal }),
    staleTime: STALE_TIME.public,
  }),
  games: (services: FrontendServices) => ({
    queryKey: queryKeys.public(services.mode, 'games'),
    queryFn: ({ signal }: QueryFnContext) => services.games.listGames({ signal }),
    staleTime: STALE_TIME.public,
  }),
};

/** City visitor identity (GET /city/me). Session-scoped: removed on sign-out/user change. */
export const cityMeQuery = (services: FrontendServices) => ({
  queryKey: queryKeys.sessionScoped(services.mode, 'city-me'),
  queryFn: ({ signal }: QueryFnContext) => services.city.getMe({ signal }),
  staleTime: STALE_TIME.session,
});

export const sessionQuery = (services: FrontendServices) => ({
  queryKey: queryKeys.session(services.mode),
  queryFn: ({ signal }: QueryFnContext) => services.session.getSession({ signal }),
  staleTime: STALE_TIME.session,
});
