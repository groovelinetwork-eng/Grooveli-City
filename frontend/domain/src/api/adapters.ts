/**
 * Typed adapters: API transport models (generated) → frontend domain models.
 *
 * Convention
 * - One `adaptX(dto, operation)` per transport model. Fields are copied
 *   explicitly so the compiler flags any contract drift.
 * - Where the spec is looser than the domain (e.g. `status: string` vs a
 *   union), the adapter narrows. Unknown values raise `unexpected-response`
 *   instead of being guessed.
 * - Missing optional fields stay absent, nulls stay null, empty arrays stay
 *   empty. Adapters never invent values.
 */
import type { CityEvent, DistrictId, Job, OrganizationPublicProfile } from '../types';
import type { PublicHqProjection, PublicVacancy } from '../projections';
import { DEFAULT_AVATAR, avatarSchema } from '../avatar';
import type { AvatarConfig } from '../types';
import { contractViolation } from './errors';
import type { ApiSchemas, Paginated } from './types';

export type JobDto = ApiSchemas['Job'];
export type PublicVacancyDto = ApiSchemas['PublicVacancy'];
export type OrganizationProfileDto = ApiSchemas['OrganizationPublicProfile'];
export type PublicHqDto = ApiSchemas['PublicHqProjection'];
export type CityEventDto = ApiSchemas['CityEvent'];
export type CityWorldDto = ApiSchemas['CityWorld'];
export type GameListDto = ApiSchemas['GameList'];
export type GameIdDto = ApiSchemas['GameId'];

function oneOf<T extends string>(value: string, allowed: readonly T[], field: string, operation: string): T {
  if ((allowed as readonly string[]).includes(value)) return value as T;
  throw contractViolation(operation, `Unknown ${field} "${value.slice(0, 40)}"`);
}

// ── Pagination ────────────────────────────────────────────────────────────
export interface PageDto<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export function adaptPage<T, R>(dto: PageDto<T>, map: (item: T) => R, operation: string): Paginated<R> {
  if (!Array.isArray(dto?.items)) throw contractViolation(operation, 'Paginated response has no items array');
  return {
    items: dto.items.map(map),
    page: dto.page,
    pageSize: dto.pageSize,
    total: dto.total,
    hasNextPage: dto.page * dto.pageSize < dto.total,
  };
}

// ── Jobs ─────────────────────────────────────────────────────────────────
const JOB_STATUSES = ['draft', 'published', 'closed'] as const satisfies readonly Job['status'][];

export function adaptJob(dto: JobDto, operation: string): Job {
  return {
    id: dto.id,
    organizationId: dto.organizationId,
    title: dto.title,
    department: dto.department,
    district: dto.district,
    location: dto.location,
    workMode: dto.workMode,
    employmentType: dto.employmentType,
    level: dto.level,
    minYears: dto.minYears,
    salaryMin: dto.salaryMin,
    salaryMax: dto.salaryMax,
    skills: [...dto.skills],
    requiredQualifications: [...dto.requiredQualifications],
    description: dto.description,
    responsibilities: [...dto.responsibilities],
    postedOn: dto.postedOn,
    closesOn: dto.closesOn,
    status: oneOf(dto.status, JOB_STATUSES, 'job status', operation),
  };
}

export function adaptPublicVacancy(dto: PublicVacancyDto): PublicVacancy {
  return { id: dto.id, title: dto.title, department: dto.department, workMode: dto.workMode, employmentType: dto.employmentType, postedOn: dto.postedOn };
}

// ── Organisations ────────────────────────────────────────────────────────
const ORG_SIZES = ['1-10', '11-50', '51-200', '201-1000', '1000+'] as const satisfies readonly OrganizationPublicProfile['size'][];

export function adaptOrganizationProfile(dto: OrganizationProfileDto, operation: string): OrganizationPublicProfile {
  return {
    id: dto.id,
    name: dto.name,
    tagline: dto.tagline,
    logoColor: dto.logoColor,
    logoGlyph: dto.logoGlyph,
    industry: dto.industry,
    district: dto.district,
    description: dto.description,
    website: dto.website,
    size: oneOf(dto.size, ORG_SIZES, 'organisation size', operation),
    structure: dto.structure,
    workArrangements: [...dto.workArrangements],
    values: [...dto.values],
    culture: { ...dto.culture },
    benefits: [...dto.benefits],
    headquarters: dto.headquarters,
    verified: dto.verified,
  };
}

/** `GET /orgs/{orgId}`: public profile plus its published vacancies. */
export interface PublicOrganizationDetail {
  profile: OrganizationPublicProfile;
  vacancies: PublicVacancy[];
}

// ── City ─────────────────────────────────────────────────────────────────
const EVENT_KINDS = ['career-fair', 'meetup', 'workshop', 'social', 'conference'] as const satisfies readonly CityEvent['kind'][];

export function adaptCityEvent(dto: CityEventDto, operation: string): CityEvent {
  return {
    id: dto.id,
    title: dto.title,
    kind: oneOf(dto.kind, EVENT_KINDS, 'event kind', operation),
    district: dto.district,
    venue: dto.venue,
    start: dto.start,
    end: dto.end,
    host: dto.host,
    ...(dto.hostOrganizationId === undefined ? {} : { hostOrganizationId: dto.hostOrganizationId }),
    description: dto.description,
    capacity: dto.capacity,
    attendeeCount: dto.attendeeCount,
    tags: [...dto.tags],
    ...(dto.communityId === undefined ? {} : { communityId: dto.communityId }),
  };
}

export function adaptPublicHq(dto: PublicHqDto, operation: string): PublicHqProjection {
  const o = dto.organization;
  return {
    organization: {
      id: o.id,
      name: o.name,
      tagline: o.tagline,
      logoColor: o.logoColor,
      logoGlyph: o.logoGlyph,
      industry: o.industry,
      district: o.district,
      description: o.description,
      website: o.website,
      values: [...o.values],
      culture: { ...o.culture },
      benefits: [...o.benefits],
      workArrangements: [...o.workArrangements],
      size: oneOf(o.size, ORG_SIZES, 'organisation size', operation),
      verified: o.verified,
    },
    vacancies: dto.vacancies.map(adaptPublicVacancy),
    departments: [...dto.departments],
    directory: dto.directory.map((d) => ({ name: d.name, title: d.title, department: d.department })),
    announcements: dto.announcements.map((a) => ({ id: a.id, title: a.title, body: a.body, publishedAt: a.publishedAt })),
  };
}

/** City world as served by `GET /city/world`. Same shape the city builds from fixtures. */
export interface CityWorldSnapshot {
  hqs: PublicHqProjection[];
  events: CityEvent[];
  /** Published job count per district, exactly as reported (districts with no jobs may be absent). */
  jobCounts: Partial<Record<DistrictId, number>>;
}

export function adaptCityWorld(dto: CityWorldDto, operation: string): CityWorldSnapshot {
  if (!Array.isArray(dto?.hqs) || !Array.isArray(dto?.events)) throw contractViolation(operation, 'City world is missing hqs or events');
  const jobCounts: Partial<Record<DistrictId, number>> = {};
  for (const [district, count] of Object.entries(dto.jobCounts ?? {})) {
    if (typeof count !== 'number' || count < 0) throw contractViolation(operation, `Invalid job count for "${district.slice(0, 30)}"`);
    jobCounts[district as DistrictId] = count;
  }
  return { hqs: dto.hqs.map((h) => adaptPublicHq(h, operation)), events: dto.events.map((e) => adaptCityEvent(e, operation)), jobCounts };
}

// ── Games (bare, non-enveloped response) ─────────────────────────────────
export type GameAvailabilityDto = GameListDto['games'][number]['availability'];

export interface GameCatalogueEntry {
  id: GameIdDto;
  availability: GameAvailabilityDto;
  /** Optional status note from the service; absent when not provided. */
  message?: string;
}

export function adaptGameList(dto: GameListDto, operation: string): GameCatalogueEntry[] {
  if (!dto || !Array.isArray(dto.games)) throw contractViolation(operation, 'Game list has no games array');
  return dto.games.map((g) => ({ id: g.id, availability: g.availability, ...(g.message === undefined ? {} : { message: g.message }) }));
}

// ── City identity (GET /city/me: public-safe, personalised when signed in) ─
export type CityMeDto = ApiSchemas['CityMe'];

/** What the city may show about the signed-in visitor. Never email, ids or tokens. */
export interface CityVisitor {
  displayName: string;
  level: number;
  levelProgress: number;
  avatar: AvatarConfig;
  /** false when the backend's avatar did not match the cosmetic schema and the default is shown instead. */
  avatarFromProfile: boolean;
}

export function adaptCityMe(dto: CityMeDto | null, operation: string): CityVisitor | null {
  if (dto === null) return null;
  if (!dto || typeof dto.displayName !== 'string') throw contractViolation(operation, 'City identity has no displayName');
  const avatar = avatarSchema.safeParse(dto.avatar);
  return {
    displayName: dto.displayName,
    level: dto.level,
    levelProgress: Math.min(1, Math.max(0, dto.levelProgress)),
    avatar: avatar.success ? avatar.data : DEFAULT_AVATAR,
    avatarFromProfile: avatar.success,
  };
}
