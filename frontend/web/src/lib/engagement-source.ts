'use client';

/**
 * Engagement source: focused, build-time mode-split hooks for the existing
 * engagement pages (same pattern as `hr-source.ts`). Mock pages keep the demo
 * store; API pages show only backend records and never fall back to demo data.
 *
 * API mode: keys carry user AND organisation (cleared on switch or sign-out);
 * lists used for counts are read completely and flagged when partial; writes
 * are once-only per action, never retried, and followed by a re-read (and the
 * notification count, since engagement actions can notify people).
 */
import { useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Announcement, CultureInitiative, FeedbackItem, Recognition, TeamActivity } from '@grooveli/frontend-domain';
import {
  accessFromSession,
  engagementQueries,
  queryKeys,
  validateAnnouncement,
  validateInitiative,
  validateRecognition,
  validateSurvey,
  validateSurveyAnswers,
  type AnnouncementInput,
  type ActivityInput,
  type ApiSurvey,
  type FeedbackInput,
  type InitiativeInput,
  type SurveyAnswers,
  type SurveyInput,
} from '@grooveli/frontend-domain/api';
import { config } from '@/lib/config';
import { useDemoStore } from '@/lib/store/store';
import { useOrgId } from '@/lib/store/org-hooks';
import { getService } from '@/lib/services';
import { useAuth } from '@/lib/auth/api-auth';
import { getEngagementService } from '@/lib/api/runtime';
import type { HrList } from '@/lib/hr-source';

const API = config.dataMode === 'api';
const svc = () => getEngagementService();
export type ApiFeedbackItem = FeedbackItem & { author?: string | null };

function useScope() {
  const auth = useAuth();
  return { auth, userId: auth.session?.user.id ?? '', orgId: accessFromSession(auth.session).activeMembership?.organizationId ?? '' };
}
type Factory<T> = { queryKey: readonly unknown[]; queryFn: (c: { signal: AbortSignal }) => Promise<T>; staleTime: number };
function useScopedQuery<T>(make: (u: string, o: string) => Factory<T>, enabled = true) {
  const { auth, userId, orgId } = useScope();
  const f = make(userId, orgId);
  return useQuery({ ...f, queryKey: [...f.queryKey], queryFn: auth.epoch.guard(f.queryFn), enabled: !!userId && !!orgId && enabled });
}
/** Drops records from another organisation (e.g. a stale answer after a switch). */
function useOwnOrg<T extends { organizationId: string }>(rows: T[] | undefined): T[] {
  const { orgId } = useScope();
  return (rows ?? []).filter((r) => r.organizationId === orgId);
}

// ── reads ─────────────────────────────────────────────────────────────────
export const useAnnouncements: () => HrList<Announcement> = API
  ? () => {
      const q = useScopedQuery((u, o) => engagementQueries.announcements(svc(), u, o));
      return { items: useOwnOrg(q.data?.items), complete: q.data?.complete ?? true, query: q };
    }
  : () => {
      const orgId = useOrgId();
      return { items: useDemoStore(useShallow((s) => s.announcements.filter((a) => a.organizationId === orgId))), complete: true };
    };

export const useRecognitionWall: () => HrList<Recognition> = API
  ? () => {
      const q = useScopedQuery((u, o) => engagementQueries.recognition(svc(), u, o));
      return { items: useOwnOrg(q.data?.items), complete: q.data?.complete ?? true, query: q };
    }
  : () => {
      const orgId = useOrgId();
      return { items: useDemoStore(useShallow((s) => s.recognition.filter((r) => r.organizationId === orgId))), complete: true };
    };

export const useFeedbackList: (enabled?: boolean) => HrList<ApiFeedbackItem> = API
  ? (enabled = true) => {
      const q = useScopedQuery((u, o) => engagementQueries.feedback(svc(), u, o), enabled);
      return { items: useOwnOrg(q.data?.items), complete: q.data?.complete ?? true, query: q };
    }
  : () => {
      const orgId = useOrgId();
      return { items: useDemoStore(useShallow((s) => s.feedback.filter((f) => f.organizationId === orgId))), complete: true };
    };

export const useActivities: () => HrList<TeamActivity> = API
  ? () => {
      const q = useScopedQuery((u, o) => engagementQueries.activities(svc(), u, o));
      return { items: useOwnOrg(q.data), complete: true, query: q };
    }
  : () => {
      const orgId = useOrgId();
      return { items: useDemoStore(useShallow((s) => s.activities.filter((a) => a.organizationId === orgId))), complete: true };
    };

export const useInitiatives: () => HrList<CultureInitiative> = API
  ? () => {
      const q = useScopedQuery((u, o) => engagementQueries.initiatives(svc(), u, o));
      return { items: useOwnOrg(q.data), complete: true, query: q };
    }
  : () => {
      const orgId = useOrgId();
      return { items: useDemoStore(useShallow((s) => s.initiatives.filter((i) => i.organizationId === orgId))), complete: true };
    };

/** API mode: surveys with the caller's own participation state and (managers only) aggregate results. */
export function useApiSurveys() {
  const q = useScopedQuery((u, o) => engagementQueries.surveys(svc(), u, o));
  return { items: useOwnOrg(q.data), complete: true, query: q } as HrList<ApiSurvey>;
}
/** API mode: workforce aggregates for a date range. */
export function useApiWorkforce(range: { from?: string; to?: string }) {
  return useScopedQuery((u, o) => engagementQueries.workforce(svc(), u, o, range));
}

// ── operations ────────────────────────────────────────────────────────────
export interface EngagementOps {
  publishAnnouncement(input: AnnouncementInput, authorName: string): Promise<void>;
  deleteAnnouncement(id: string): Promise<void>;
  giveRecognition(input: { toEmployeeId: string; value: string; message: string }, fromName: string, selfEmployeeId?: string | null): Promise<void>;
  react(id: string): Promise<void>;
  submitFeedback(input: FeedbackInput): Promise<void>;
  setFeedbackStatus(id: string, status: FeedbackItem['status']): Promise<void>;
  saveActivity(id: string, input: ActivityInput): Promise<void>;
  saveInitiative(initiative: CultureInitiative): Promise<void>;
  /** API only. */
  updateAnnouncement?(id: string, input: AnnouncementInput): Promise<void>;
  setRsvp?(activityId: string, attending: boolean): Promise<void>;
  saveSurvey?(id: string, input: SurveyInput): Promise<void>;
  respondToSurvey?(survey: ApiSurvey, answers: SurveyAnswers): Promise<'submitted' | 'already-answered'>;
}

function useMockEngagementOps(): EngagementOps {
  const orgId = useOrgId() ?? '';
  const e = () => getService().engagement;
  return {
    publishAnnouncement: (i, author) => e().publishAnnouncement({ organizationId: orgId, title: i.title, body: i.body, author, audience: i.audience, departmentId: i.audience === 'department' ? i.departmentId : undefined, pinned: i.pinned }),
    deleteAnnouncement: (id) => e().deleteAnnouncement(id),
    giveRecognition: (i, from) => e().giveRecognition({ organizationId: orgId, from, toEmployeeId: i.toEmployeeId, value: i.value, message: i.message }),
    react: (id) => e().reactToRecognition(id),
    submitFeedback: (i) => e().submitFeedback({ organizationId: orgId, ...i }),
    setFeedbackStatus: (id, s) => e().setFeedbackStatus(id, s),
    saveActivity: (id, i) => e().saveActivity({ id, organizationId: orgId, ...i }),
    saveInitiative: (i) => e().saveInitiative(i),
  };
}

function useApiEngagementOps(): EngagementOps {
  const { auth, userId, orgId } = useScope();
  const qc = useQueryClient();
  const busy = useRef(new Set<string>());
  const write = async <R,>(key: string, scopes: string[], fn: (o: string) => Promise<R>): Promise<R> => {
    if (!orgId) throw new Error('No organisation selected.');
    if (busy.current.has(key)) throw new Error('This action is already in progress.');
    busy.current.add(key);
    try {
      return await fn(orgId);
    } catch (err) {
      if ((err as { category?: string })?.category === 'forbidden') void auth.refresh();
      throw err;
    } finally {
      busy.current.delete(key);
      await Promise.all(scopes.map((s) => qc.invalidateQueries({ queryKey: queryKeys.org('api', userId, orgId, s) })));
      await qc.invalidateQueries({ queryKey: queryKeys.user('api', userId, 'notifications') });
    }
  };
  return {
    async publishAnnouncement(input) {
      const problem = validateAnnouncement(input);
      if (problem) throw new Error(problem);
      await write('announcement:new', ['eng-announcements'], (o) => svc().createAnnouncement(o, input));
    },
    async updateAnnouncement(id, input) {
      const problem = validateAnnouncement(input);
      if (problem) throw new Error(problem);
      await write(`announcement:${id}`, ['eng-announcements'], (o) => svc().updateAnnouncement(o, id, input));
    },
    deleteAnnouncement: async (id) => void (await write(`announcement-del:${id}`, ['eng-announcements'], (o) => svc().deleteAnnouncement(o, id))),
    async giveRecognition(input, _from, selfEmployeeId) {
      const problem = validateRecognition(input, selfEmployeeId);
      if (problem) throw new Error(problem);
      await write(`recognition:${input.toEmployeeId}`, ['eng-recognition'], (o) => svc().giveRecognition(o, input));
    },
    react: async (id) => void (await write(`react:${id}`, ['eng-recognition'], (o) => svc().react(o, id))),
    async submitFeedback(input) {
      if (!input.body.trim()) throw new Error('Write your feedback first.');
      await write('feedback:new', ['eng-feedback'], (o) => svc().submitFeedback(o, input));
    },
    setFeedbackStatus: async (id, s) => void (await write(`feedback:${id}`, ['eng-feedback'], (o) => svc().setFeedbackStatus(o, id, s))),
    async saveActivity(id, input) {
      if (!input.title.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error('Give the activity a title and a date.');
      await write(`activity:${id}`, ['eng-activities'], (o) => svc().saveActivity(o, id, input));
    },
    setRsvp: async (id, attending) => void (await write(`rsvp:${id}`, ['eng-activities'], (o) => svc().setRsvp(o, id, attending))),
    async saveInitiative(i) {
      const input: InitiativeInput = { title: i.title, owner: i.owner, progress: i.progress, status: i.status };
      const problem = validateInitiative(input);
      if (problem) throw new Error(problem);
      await write(`initiative:${i.id}`, ['eng-initiatives'], (o) => svc().saveInitiative(o, i.id, input));
    },
    async saveSurvey(id, input) {
      const problem = validateSurvey(input);
      if (problem) throw new Error(problem);
      await write(`survey:${id}`, ['eng-surveys'], (o) => svc().saveSurvey(o, id, input));
    },
    async respondToSurvey(survey, answers) {
      const problem = validateSurveyAnswers(survey, answers);
      if (problem) throw new Error(problem);
      try {
        await write(`respond:${survey.id}`, ['eng-surveys'], (o) => svc().respond(o, survey.id, answers));
        return 'submitted';
      } catch (err) {
        const e = err as { category?: string; outcomeUnknown?: boolean };
        // Duplicate or uncertain: the re-read survey list says whether this person has answered.
        if (e.category === 'conflict' || e.outcomeUnknown || e.category === 'unavailable') {
          const fresh = await svc().listSurveys(orgId).catch(() => null);
          if (fresh?.find((s) => s.id === survey.id)?.respondedByMe) return 'already-answered';
        }
        throw err;
      }
    },
  };
}
export const useEngagementOps: () => EngagementOps = API ? useApiEngagementOps : useMockEngagementOps;
