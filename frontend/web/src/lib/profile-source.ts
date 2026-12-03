'use client';

/**
 * One profile "source" for the candidate pages (onboarding, profile, CV,
 * privacy), so the same UI runs on the demo store (mock mode) or the backend
 * (API mode). The mode is fixed at build time, so the hook choice is stable.
 *
 * API mode: queries are user-scoped and epoch-guarded; writes are sent once
 * (never retried), PATCH only changed fields, and are reconciled by refetching
 * the authoritative profile. The CV download URL is fetched on click and never
 * cached or stored.
 */
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import type { CandidateProfile, PrivacySettings } from '@grooveli/frontend-domain';
import {
  onboardingInput,
  profilePatch,
  profileQueries,
  queryKeys,
  validateCvFile,
  type ApiCandidateProfile,
  type PrivacyPatch,
} from '@grooveli/frontend-domain/api';
import { config } from '@/lib/config';
import { useDemoStore } from '@/lib/store/store';
import { useCareerProgress } from '@/lib/store/selectors';
import { getService } from '@/lib/services';
import { useAuth } from '@/lib/auth/api-auth';
import { getCandidateProfileService } from '@/lib/api/runtime';
import { useProgress } from '@/lib/api/application-hooks';
import { invalidateSocialQueries } from '@/lib/social-source';

export type EditableProfile = CandidateProfile & Partial<Pick<ApiCandidateProfile, 'homeDistrict' | 'interests'>>;
type Xp = { award: number; reason?: string };

export interface ProfileSource {
  mode: 'mock' | 'api';
  /** null while loading or on error (API mode); see `query`. */
  profile: EditableProfile | null;
  query?: UseQueryResult<unknown>;
  progress: { level: number; reputation: number } | null;
  onboardingComplete: boolean;
  updateProfile(patch: Partial<EditableProfile>): Promise<{ xp: Xp | null }>;
  completeOnboarding(profile: EditableProfile): Promise<{ xp: Xp }>;
  cv: { accept: string; validate(file: File): string | null; attach(file: File): Promise<{ xp: Xp }>; remove(): Promise<void>; download?: () => Promise<void> };
}

const MOCK_CV_MAX = 5 * 1024 * 1024;

function useMockProfileSource(): ProfileSource {
  const profile = useDemoStore((s) => s.candidate);
  const onboarded = useDemoStore((s) => s.candidateOnboarded);
  const progress = useCareerProgress();
  const svc = getService().candidate;
  return {
    mode: 'mock',
    profile,
    progress,
    onboardingComplete: !!onboarded,
    updateProfile: (patch) => svc.updateProfile(patch),
    completeOnboarding: (p) => svc.completeOnboarding(p),
    cv: {
      accept: '.pdf,.doc,.docx',
      validate: (f) => (f.size > MOCK_CV_MAX ? 'Files must be under 5 MB.' : null),
      attach: (f) => svc.attachCv({ name: f.name, sizeKb: Math.round(f.size / 1024) }),
      remove: () => svc.removeCv(),
    },
  };
}

function useApiProfileSource(): ProfileSource {
  const auth = useAuth();
  const qc = useQueryClient();
  const userId = auth.session?.user.id ?? '';
  const svc = getCandidateProfileService();
  const q = profileQueries.profile(svc, userId);
  const query = useQuery({ ...q, queryKey: [...q.queryKey], queryFn: auth.epoch.guard(q.queryFn), enabled: !!userId });
  const progress = useProgress();

  /** Refetch the authoritative state after a confirmed write (and what depends on the profile). */
  const reconcile = async (alsoSession = false) => {
    const scopes = ['profile', 'cv', 'progress', 'job-matches', 'job-match'];
    await Promise.all(scopes.map((s) => qc.invalidateQueries({ queryKey: queryKeys.user('api', userId, s) })));
    if (alsoSession) await auth.refresh();
  };
  const onError = async (e: unknown): Promise<never> => {
    if ((e as { category?: string })?.category === 'unauthenticated') void auth.refresh();
    throw e;
  };

  return {
    mode: 'api',
    profile: query.data ?? null,
    query,
    progress: progress.data ? { level: progress.data.progress.level, reputation: progress.data.progress.reputation } : null,
    onboardingComplete: !!auth.session?.onboardingComplete,
    async updateProfile(patch) {
      const saved = query.data;
      if (!saved) throw new Error('Your profile is still loading.');
      const body = profilePatch(saved, patch);
      const r = await svc.updateProfile(body).catch(onError);
      await reconcile();
      return { xp: r.xpAward ? { award: r.xpAward } : null };
    },
    async completeOnboarding(p) {
      const saved = query.data;
      if (!saved) throw new Error('Your profile is still loading.');
      const r = await svc
        .completeOnboarding(onboardingInput({ ...saved, ...p, homeDistrict: p.homeDistrict ?? saved.homeDistrict, interests: p.interests ?? saved.interests }))
        .catch(async (e: unknown) => {
          // 409: already onboarded (e.g. in another tab). Re-read the session so the page shows that state.
          if ((e as { category?: string })?.category === 'conflict') await auth.refresh();
          return onError(e);
        });
      await reconcile(true); // the session's onboardingComplete flag comes from the backend
      return { xp: { award: r.xpAward } };
    },
    cv: {
      accept: '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      validate: (f) => validateCvFile(f, config.cvUploadMaxBytes),
      async attach(f) {
        const r = await svc.uploadCv(f).catch(onError);
        await reconcile();
        return { xp: { award: r.xpAward } };
      },
      async remove() {
        await svc.deleteCv().catch(onError);
        await reconcile();
      },
      async download() {
        // Open the tab synchronously (avoids popup blocking), then point it at the fresh signed URL.
        const tab = window.open('', '_blank');
        try {
          const url = await svc.getCvDownloadUrl();
          if (!url) throw new Error('No CV on file.');
          if (tab) {
            tab.opener = null;
            tab.location.href = url;
          } else window.location.assign(url);
        } catch (e) {
          tab?.close();
          throw e;
        }
      },
    },
  };
}

export const useProfileSource: () => ProfileSource = config.dataMode === 'api' ? useApiProfileSource : useMockProfileSource;

// ── privacy ────────────────────────────────────────────────────────────────
const PRIVACY_KEYS = ['presenceVisibility', 'showInEventAttendees', 'allowInvitations', 'allowMessages', 'profileDiscoverable'] as const;

/** Only changed, documented privacy fields (blocks are managed elsewhere). */
export function privacyPatch(saved: PrivacySettings, draft: PrivacySettings): PrivacyPatch {
  const out: Record<string, unknown> = {};
  for (const k of PRIVACY_KEYS) if (draft[k] !== saved[k]) out[k] = draft[k];
  return out as PrivacyPatch;
}

export function useApiPrivacy() {
  const auth = useAuth();
  const qc = useQueryClient();
  const userId = auth.session?.user.id ?? '';
  const svc = getCandidateProfileService();
  const q = profileQueries.privacy(svc, userId);
  const query = useQuery({ ...q, queryKey: [...q.queryKey], queryFn: auth.epoch.guard(q.queryFn), enabled: !!userId });
  return {
    query,
    async save(draft: PrivacySettings) {
      if (!query.data) return;
      const patch = privacyPatch(query.data as PrivacySettings, draft);
      if (Object.keys(patch).length === 0) return;
      const next = await svc.updatePrivacy(patch); // authoritative answer
      qc.setQueryData(q.queryKey, next);
      await invalidateSocialQueries(qc, userId);
    },
  };
}

/** The live profile alone (dashboard). */
export function useApiProfile() {
  const auth = useAuth();
  const userId = auth.session?.user.id ?? '';
  const q = profileQueries.profile(getCandidateProfileService(), userId);
  return useQuery({ ...q, queryKey: [...q.queryKey], queryFn: auth.epoch.guard(q.queryFn), enabled: !!userId });
}
