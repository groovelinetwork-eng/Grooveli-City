import {
  CITY_EVENTS,
  DISTRICTS,
  PUBLIC_HQS,
  PUBLIC_JOB_COUNTS,
  isSafeId,
  type CityBridgePayload,
  type CityEvent,
  type DistrictId,
  type PublicHqProjection,
} from '@grooveli/frontend-domain/public';
import type { CityWorldSnapshot } from '@grooveli/frontend-domain/api';
import { PLACED_BUILDINGS, type PlacedBuilding } from '../world/layout';

/**
 * Public world data for the city. Mock mode overlays public-only updates from
 * the web bridge; API mode accepts only the generated public projection.
 */
export interface WorldData {
  hqs: PublicHqProjection[];
  events: CityEvent[];
  jobCounts: Record<string, number>;
  source: 'fixtures' | 'fixtures+bridge' | 'api' | 'pending';
  status: 'ready' | 'loading' | 'error';
  unsupportedItems: number;
}

const supportedDistrict = (district: string): district is DistrictId => DISTRICTS.some((candidate) => candidate.id === district);

export function pendingWorldData(status: 'loading' | 'error' = 'loading'): WorldData {
  return { hqs: [], events: [], jobCounts: {}, source: 'pending', status, unsupportedItems: 0 };
}

/** Drops unsupported IDs/districts without ever substituting fixture records. */
export function worldDataFromSnapshot(snapshot: CityWorldSnapshot): WorldData {
  let unsupportedItems = 0;
  const hqs = snapshot.hqs.flatMap((hq) => {
    if (!isSafeId(hq.organization.id) || !supportedDistrict(hq.organization.district)) {
      unsupportedItems += 1;
      return [];
    }
    const vacancies = hq.vacancies.filter((vacancy) => {
      const supported = isSafeId(vacancy.id);
      if (!supported) unsupportedItems += 1;
      return supported;
    });
    return [vacancies.length === hq.vacancies.length ? hq : { ...hq, vacancies }];
  });
  const events = snapshot.events.filter((event) => {
    const supported = isSafeId(event.id) && supportedDistrict(event.district);
    if (!supported) unsupportedItems += 1;
    return supported;
  });
  const jobCounts: Record<string, number> = {};
  for (const [district, count] of Object.entries(snapshot.jobCounts)) {
    if (!supportedDistrict(district)) {
      unsupportedItems += 1;
      continue;
    }
    jobCounts[district] = count;
  }
  return { hqs, events, jobCounts, source: 'api', status: 'ready', unsupportedItems };
}

/** Bind public organizations to authored locations by stable ID only. */
export function buildingsForWorld(data: WorldData): PlacedBuilding[] {
  if (data.source === 'fixtures' || data.source === 'fixtures+bridge') return PLACED_BUILDINGS;
  const hqsById = new Map(data.hqs.map((hq) => [hq.organization.id, hq]));
  return PLACED_BUILDINGS.map((building) => {
    if (!building.organizationId) return building;
    const hq = hqsById.get(building.organizationId);
    if (hq && hq.organization.district === building.district) {
      return {
        ...building,
        name: hq.organization.name,
        color: hq.organization.logoColor,
        accent: hq.organization.logoColor,
      };
    }
    return {
      ...building,
      organizationId: undefined,
      name: 'Office building',
      color: '#475569',
      accent: '#475569',
      enterable: false,
      entrance: null,
      decor: true,
    };
  });
}

export function buildWorldData(bridge: CityBridgePayload | null): WorldData {
  if (!bridge || Object.keys(bridge.publicOrgUpdates).length === 0) {
    return { hqs: PUBLIC_HQS, events: CITY_EVENTS, jobCounts: PUBLIC_JOB_COUNTS, source: 'fixtures', status: 'ready', unsupportedItems: 0 };
  }
  const hqs = PUBLIC_HQS.map((hq) => {
    const upd = bridge.publicOrgUpdates[hq.organization.id];
    return upd ? { ...hq, vacancies: upd.vacancies, announcements: upd.announcements } : hq;
  });
  const jobCounts: Record<string, number> = {};
  for (const hq of hqs) jobCounts[hq.organization.district] = (jobCounts[hq.organization.district] ?? 0) + hq.vacancies.length;
  return { hqs, events: CITY_EVENTS, jobCounts, source: 'fixtures+bridge', status: 'ready', unsupportedItems: 0 };
}

export function eventsIn(data: WorldData, district: DistrictId): CityEvent[] {
  return data.events.filter((e) => e.district === district).sort((a, b) => a.start.localeCompare(b.start));
}
