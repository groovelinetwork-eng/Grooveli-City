/**
 * Candidate profile, onboarding, CV file and privacy settings (signed-in, API mode).
 *
 * - Updates are PATCHes of only the changed, documented fields, so unrelated
 *   fields are never overwritten. The backend answers with XP only, so callers
 *   refetch `GET /me/profile` as the authoritative state.
 * - Writes are sent once and never retried automatically.
 * - The CV's signed download URL (5 minutes) is fetched on demand, returned to
 *   the caller and never cached, logged or stored.
 */
import type { CandidateProfile, DistrictId } from '../types';
import type { ApiClient } from './client';
import { contractViolation } from './errors';
import { queryKeys, STALE_TIME } from './query';
import type { ApiSchemas, CallOptions } from './types';

type Call = Pick<CallOptions, 'signal'>;
export type ProfilePatch = ApiSchemas['CandidateProfilePatch'];
export type OnboardingInput = ApiSchemas['CandidateProfileInput'];
export type PrivacySettingsDto = ApiSchemas['PrivacySettings'];
export type PrivacyPatch = ApiSchemas['PrivacySettingsPatch'];

/** The live profile: the domain profile plus the fields only the backend stores. */
export type ApiCandidateProfile = CandidateProfile & { homeDistrict: DistrictId; interests: string[] };

/** Fields the backend accepts in PATCH /me/profile (id and cvFile are read-only). */
export const PROFILE_PATCH_KEYS = [
  'displayName', 'headline', 'location', 'gender', 'yearsExperience', 'orientation', 'personality', 'avatar', 'photoDataUrl',
  'summary', 'skills', 'certifications', 'experience', 'education', 'preferences', 'visibility', 'homeDistrict', 'interests',
] as const satisfies readonly (keyof ProfilePatch)[];

/** Only the documented fields whose value differs from the saved profile. */
export function profilePatch(saved: Partial<ApiCandidateProfile>, draft: Partial<ApiCandidateProfile>): ProfilePatch {
  const patch: Record<string, unknown> = {};
  for (const k of PROFILE_PATCH_KEYS) {
    if (!(k in draft)) continue;
    if (JSON.stringify(draft[k]) !== JSON.stringify(saved[k])) patch[k] = draft[k];
  }
  return patch as ProfilePatch;
}

/** The full onboarding body from a profile (drops read-only fields). */
export function onboardingInput(p: ApiCandidateProfile): OnboardingInput {
  const out: Record<string, unknown> = {};
  for (const k of PROFILE_PATCH_KEYS) out[k] = p[k];
  return out as OnboardingInput;
}

// ── CV files ──────────────────────────────────────────────────────────────
export const CV_BACKEND_MAX_BYTES = 5 * 1024 * 1024;
/**
 * Default effective limit: the backend allows 5 MB, but a Vercel function
 * accepts ~4.5 MB request bodies, and the multipart envelope adds a little.
 * 4 MiB leaves a safe margin. Configurable per deployment, never above 5 MB.
 */
export const CV_DEFAULT_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;
export const CV_TYPES: Readonly<Record<string, string>> = {
  'application/pdf': '.pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
};

export function effectiveCvLimit(configured?: number | null): number {
  const n = Number(configured);
  return Number.isFinite(n) && n > 0 ? Math.min(n, CV_BACKEND_MAX_BYTES) : CV_DEFAULT_UPLOAD_MAX_BYTES;
}

/** Client-side checks before upload (the backend checks again). */
export function validateCvFile(file: { name: string; size: number; type: string }, maxBytes: number): string | null {
  const ext = file.name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? '';
  const typeOk = file.type ? file.type in CV_TYPES : false;
  const extOk = Object.values(CV_TYPES).includes(ext);
  if (!(typeOk || (!file.type && extOk)) || !extOk) return 'Upload a PDF or Word (.docx) file.';
  if (file.size === 0) return 'This file is empty.';
  if (file.size > maxBytes) return `Files must be ${(maxBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB or smaller.`;
  return null;
}

export interface CandidateProfileService {
  getProfile(opts?: Call): Promise<ApiCandidateProfile>;
  updateProfile(patch: ProfilePatch, opts?: Call): Promise<{ xpAward: number }>;
  completeOnboarding(input: OnboardingInput, opts?: Call): Promise<{ xpAward: number }>;
  uploadCv(file: File, opts?: Call): Promise<{ xpAward: number }>;
  deleteCv(opts?: Call): Promise<void>;
  /** A fresh short-lived download URL, or null when no CV is on file. Not cached. */
  getCvDownloadUrl(opts?: Call): Promise<string | null>;
  getPrivacy(opts?: Call): Promise<PrivacySettingsDto>;
  updatePrivacy(patch: PrivacyPatch, opts?: Call): Promise<PrivacySettingsDto>;
}

const VISIBILITY = new Set(['public', 'employers', 'private']);

export function adaptProfile(dto: ApiSchemas['CandidateProfile']): ApiCandidateProfile {
  const op = 'GET /me/profile';
  if (!dto || typeof dto.id !== 'string' || !VISIBILITY.has(dto.visibility) || !dto.preferences || !Array.isArray(dto.skills)) {
    throw contractViolation(op, 'Profile is missing required fields');
  }
  return {
    id: dto.id,
    displayName: dto.displayName ?? '',
    headline: dto.headline ?? '',
    location: dto.location ?? '',
    gender: dto.gender ?? null,
    yearsExperience: dto.yearsExperience ?? 0,
    orientation: dto.orientation,
    personality: dto.personality ? { ...dto.personality } : null,
    avatar: { ...dto.avatar },
    photoDataUrl: dto.photoDataUrl ?? null,
    summary: dto.summary ?? '',
    skills: dto.skills.map((s) => ({ name: s.name, level: s.level })),
    certifications: [...(dto.certifications ?? [])],
    experience: (dto.experience ?? []).map((e) => ({ id: e.id, title: e.title, company: e.company, start: e.start, end: e.end ?? null, summary: e.summary ?? '' })),
    education: (dto.education ?? []).map((e) => ({ id: e.id, school: e.school, qualification: e.qualification, year: e.year })),
    preferences: {
      desiredRoles: [...(dto.preferences.desiredRoles ?? [])],
      locations: [...(dto.preferences.locations ?? [])],
      minSalary: dto.preferences.minSalary ?? 0,
      workModes: [...(dto.preferences.workModes ?? [])],
      employmentTypes: [...(dto.preferences.employmentTypes ?? [])],
    },
    cvFile: dto.cvFile ? { name: dto.cvFile.name, sizeKb: dto.cvFile.sizeKb, addedAt: dto.cvFile.addedAt } : null,
    visibility: dto.visibility,
    homeDistrict: dto.homeDistrict,
    interests: [...(dto.interests ?? [])],
  };
}

export function createCandidateProfileService(client: ApiClient): CandidateProfileService {
  return {
    async getProfile(opts = {}) {
      return adaptProfile(await client.get('/me/profile', { signal: opts.signal }));
    },
    async updateProfile(patch, opts = {}) {
      if (Object.keys(patch).length === 0) return { xpAward: 0 }; // nothing changed: no request
      await client.ensureReady({ signal: opts.signal });
      const r = await client.patch('/me/profile', { body: patch, timeoutProfile: 'auth', signal: opts.signal });
      return { xpAward: r?.xp?.award ?? 0 };
    },
    async completeOnboarding(input, opts = {}) {
      await client.ensureReady({ signal: opts.signal });
      const r = await client.post('/me/onboarding', { body: input, timeoutProfile: 'auth', signal: opts.signal });
      return { xpAward: r?.xp?.award ?? 0 };
    },
    async uploadCv(file, opts = {}) {
      await client.ensureReady({ signal: opts.signal });
      const form = new FormData();
      form.append('file', file, file.name);
      const r = await client.post('/me/cv', { body: form, timeoutProfile: 'transfer', signal: opts.signal });
      return { xpAward: r?.xp?.award ?? 0 };
    },
    async deleteCv(opts = {}) {
      await client.delete('/me/cv', { timeoutProfile: 'auth', signal: opts.signal });
    },
    async getCvDownloadUrl(opts = {}) {
      const cv = await client.get('/me/cv', { signal: opts.signal });
      if (cv == null) return null;
      if (typeof cv.downloadUrl !== 'string' || !/^https?:\/\//.test(cv.downloadUrl)) throw contractViolation('GET /me/cv', 'CV download URL is missing');
      return cv.downloadUrl;
    },
    async getPrivacy(opts = {}) {
      const p = await client.get('/me/privacy', { signal: opts.signal });
      if (!p || typeof p.profileDiscoverable !== 'boolean') throw contractViolation('GET /me/privacy', 'Privacy settings are missing');
      return { ...p, blockedIds: [...(p.blockedIds ?? [])] };
    },
    async updatePrivacy(patch, opts = {}) {
      const p = await client.patch('/me/privacy', { body: patch, timeoutProfile: 'auth', signal: opts.signal });
      if (!p || typeof p.profileDiscoverable !== 'boolean') throw contractViolation('PATCH /me/privacy', 'Privacy settings are missing');
      return { ...p, blockedIds: [...(p.blockedIds ?? [])] };
    },
  };
}

/** User-scoped query factories. */
export const profileQueries = {
  profile: (svc: CandidateProfileService, userId: string) => ({
    queryKey: queryKeys.user('api', userId, 'profile'),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.getProfile({ signal }),
    staleTime: STALE_TIME.private,
  }),
  privacy: (svc: CandidateProfileService, userId: string) => ({
    queryKey: queryKeys.user('api', userId, 'privacy'),
    queryFn: ({ signal }: { signal: AbortSignal }) => svc.getPrivacy({ signal }),
    staleTime: STALE_TIME.private,
  }),
};

/** Profile completion from the live profile (same signals the mock "profile strength" uses). */
export function profileCompletion(p: ApiCandidateProfile): { percent: number; missing: string[] } {
  const checks: [boolean, string][] = [
    [p.displayName.trim().length >= 2, 'name'],
    [p.headline.trim().length > 3, 'headline'],
    [p.summary.trim().length > 20, 'summary'],
    [p.skills.length >= 3, 'at least 3 skills'],
    [p.experience.length > 0, 'experience'],
    [p.education.length > 0, 'education'],
    [p.preferences.desiredRoles.length > 0, 'desired roles'],
    [p.cvFile !== null, 'CV'],
    [p.photoDataUrl !== null, 'photo'],
    [p.certifications.length > 0, 'certifications'],
  ];
  const done = checks.filter(([ok]) => ok).length;
  return { percent: Math.round((done / checks.length) * 100), missing: checks.filter(([ok]) => !ok).map(([, label]) => label) };
}
