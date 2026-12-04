'use client';

/**
 * Feature hooks for integrated read operations. UI components call these —
 * never fetch() directly. Each hook wraps a shared query factory, so keys,
 * cancellation and retry policy are consistent across web and city.
 */
import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { publicQueries, sessionQuery, type ConnectivitySnapshot, type EventSearch, type JobSearch, type OrganizationSearch } from '@grooveli/frontend-domain/api';
import { connectivity, getFrontendServices } from './runtime';

export function usePublicJobs(search: JobSearch = {}, opts: { enabled?: boolean } = {}) {
  return useQuery({ ...publicQueries.jobs(getFrontendServices(), search), enabled: opts.enabled ?? true });
}

export function usePublicJob(jobId: string | null | undefined) {
  return useQuery({ ...publicQueries.job(getFrontendServices(), jobId ?? ''), enabled: !!jobId });
}

export function usePublicOrganization(organizationId: string | null | undefined) {
  return useQuery({ ...publicQueries.organization(getFrontendServices(), organizationId ?? ''), enabled: !!organizationId });
}

export function useOrganizations(search: OrganizationSearch = {}) {
  return useQuery(publicQueries.organizations(getFrontendServices(), search));
}

export function useEvents(search: EventSearch = {}) {
  return useQuery(publicQueries.events(getFrontendServices(), search));
}

export function usePublicHq(organizationId: string | null | undefined) {
  return useQuery({ ...publicQueries.hq(getFrontendServices(), organizationId ?? ''), enabled: !!organizationId });
}

export function useCityWorld() {
  return useQuery(publicQueries.cityWorld(getFrontendServices()));
}

export function useGamesCatalogue() {
  return useQuery(publicQueries.games(getFrontendServices()));
}

/**
 * Backend session (API mode). Prepared for Step 2: not yet wired into route
 * protection, which still uses the demo persona in mock mode.
 */
export function useBackendSession(opts: { enabled?: boolean } = {}) {
  return useQuery({ ...sessionQuery(getFrontendServices()), enabled: opts.enabled ?? true });
}

const subscribe = (l: () => void) => connectivity.subscribe(l);
const snapshot = () => connectivity.getSnapshot();

/** Connectivity of the API client (idle / busy / slow / unreachable). */
export function useConnectivity(): ConnectivitySnapshot {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
