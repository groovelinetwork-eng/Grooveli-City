'use client';

/**
 * HR source: small, focused hooks that feed the existing HR pages from the
 * demo store (mock mode) or the backend (API mode). Each page calls only the
 * hooks it needs, so nothing fetches every HR resource at once.
 *
 * Each hook is chosen once at build time (`config.dataMode`), so mock pages
 * never touch API-only providers or services, and API pages never fall back
 * to demo data.
 *
 * API mode: the active organisation and roles come from the session (Step 2);
 * queries are keyed by user AND organisation and epoch-guarded (cleared on
 * switch or sign-out); lists used for totals are read completely and flagged
 * when partial; writes are once-only per action, never retried, and followed
 * by a re-read. The backend scopes what managers and employees may see.
 */
import { useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { can, type AttendanceEntry, type Department, type EmployeeRecord, type LeaveRequest, type LeaveType, type OfficeLocation, type PerformanceReview, type Permission, type Policy } from '@grooveli/frontend-domain';
import {
  accessFromSession,
  employeePatch,
  hrQueries,
  isUncertainWrite,
  queryKeys,
  validateEmployeeCreate,
  validateHrDocument,
  validateLeaveRequest,
  type DateRange,
  type EmployeeCreate,
  type MyEmployment,
} from '@grooveli/frontend-domain/api';
import { config } from '@/lib/config';
import { useDemoStore } from '@/lib/store/store';
import { useCan } from '@/lib/store/selectors';
import { useDepartments, useLocations, useOrgEmployees, useOrgId } from '@/lib/store/org-hooks';
import { getService } from '@/lib/services';
import { useAuth, useOptionalAuth } from '@/lib/auth/api-auth';
import { getHrService } from '@/lib/api/runtime';
import { useOrgSource } from '@/lib/org-source';

const API = config.dataMode === 'api';

export interface HrList<T> {
  items: T[];
  /** False when a backend list was read only partially. */
  complete: boolean;
  /** API mode: the query, for loading/error/permission states. */
  query?: UseQueryResult<unknown>;
}

// ── shared API plumbing ───────────────────────────────────────────────────
function useScope() {
  const auth = useAuth();
  const userId = auth.session?.user.id ?? '';
  const orgId = accessFromSession(auth.session).activeMembership?.organizationId ?? '';
  return { auth, userId, orgId };
}
type Factory<T> = { queryKey: readonly unknown[]; queryFn: (c: { signal: AbortSignal }) => Promise<T>; staleTime: number };
function useScopedQuery<T>(make: (userId: string, orgId: string) => Factory<T>, enabled = true) {
  const { auth, userId, orgId } = useScope();
  const f = make(userId, orgId);
  return useQuery({ ...f, queryKey: [...f.queryKey], queryFn: auth.epoch.guard(f.queryFn), enabled: !!userId && !!orgId && enabled });
}
const svc = () => getHrService();

// ── employees ─────────────────────────────────────────────────────────────
function useMockEmployees(includeExited = false): HrList<EmployeeRecord> {
  return { items: useOrgEmployees(includeExited), complete: true };
}
function useApiEmployees(includeExited = false): HrList<EmployeeRecord> {
  const q = useScopedQuery((u, o) => hrQueries.employees(svc(), u, o));
  const all = q.data?.items ?? [];
  return { items: includeExited ? all : all.filter((e) => e.status !== 'exited'), complete: q.data?.complete ?? true, query: q };
}
export const useHrEmployees: (includeExited?: boolean) => HrList<EmployeeRecord> = API ? useApiEmployees : useMockEmployees;

function useMockEmployee(id: string): { employee: EmployeeRecord | null; query?: UseQueryResult<unknown> } {
  const orgId = useOrgId();
  const e = useDemoStore((s) => s.employees.find((x) => x.id === id));
  return { employee: e && e.organizationId === orgId ? e : null };
}
function useApiEmployee(id: string): { employee: EmployeeRecord | null; query?: UseQueryResult<unknown> } {
  const { orgId } = useScope();
  const q = useScopedQuery((u, o) => hrQueries.employee(svc(), u, o, id), !!id);
  // Never show a record from another organisation (e.g. a stale answer after a switch).
  return { employee: q.data && q.data.organizationId === orgId ? q.data : null, query: q };
}
export const useHrEmployee: (id: string) => { employee: EmployeeRecord | null; query?: UseQueryResult<unknown> } = API ? useApiEmployee : useMockEmployee;

// ── structure references (departments, locations, names) ─────────────────
function useMockRefs(): { departments: Department[]; locations: OfficeLocation[] } {
  return { departments: useDepartments(), locations: useLocations() };
}
function useApiRefs(): { departments: Department[]; locations: OfficeLocation[] } {
  const ws = useOrgSource().workspace;
  return { departments: ws?.departments ?? [], locations: ws?.locations ?? [] };
}
export const useHrRefs: () => { departments: Department[]; locations: OfficeLocation[] } = API ? useApiRefs : useMockRefs;

export const nameOf = (rows: { id: string; name: string }[]) => {
  const m = new Map(rows.map((r) => [r.id, r.name]));
  return (id: string | null | undefined) => (id ? m.get(id) ?? '—' : '—');
};

// ── leave, attendance, reviews, policies ──────────────────────────────────
function useMockLeave(range: DateRange = {}): HrList<LeaveRequest> {
  const all = useDemoStore((s) => s.leave);
  return { items: range.employeeId ? all.filter((l) => l.employeeId === range.employeeId) : all, complete: true };
}
function useApiLeave(range: DateRange = {}): HrList<LeaveRequest> {
  const q = useScopedQuery((u, o) => hrQueries.leave(svc(), u, o, range));
  return { items: q.data?.items ?? [], complete: q.data?.complete ?? true, query: q };
}
export const useHrLeave: (range?: DateRange) => HrList<LeaveRequest> = API ? useApiLeave : useMockLeave;

function useMockAttendance(range: DateRange = {}): HrList<AttendanceEntry> {
  const all = useDemoStore(useShallow((s) => s.attendance.filter((a) => !range.employeeId || a.employeeId === range.employeeId)));
  return { items: all, complete: true };
}
function useApiAttendance(range: DateRange = {}): HrList<AttendanceEntry> {
  const q = useScopedQuery((u, o) => hrQueries.attendance(svc(), u, o, range));
  return { items: q.data?.items ?? [], complete: q.data?.complete ?? true, query: q };
}
export const useHrAttendance: (range?: DateRange) => HrList<AttendanceEntry> = API ? useApiAttendance : useMockAttendance;

function useMockReviews(): HrList<PerformanceReview> {
  return { items: useDemoStore((s) => s.reviews), complete: true };
}
function useApiReviews(): HrList<PerformanceReview> {
  const q = useScopedQuery((u, o) => hrQueries.reviews(svc(), u, o));
  return { items: q.data ?? [], complete: true, query: q };
}
export const useHrReviews: () => HrList<PerformanceReview> = API ? useApiReviews : useMockReviews;

export interface PolicyList extends HrList<Policy> {
  /** true/false when known for the signed-in person; null when the backend doesn't say (e.g. no employee record). */
  acknowledged(policyId: string): boolean | null;
}
function useMockPolicies(): PolicyList {
  const orgId = useOrgId();
  const policies = useDemoStore((s) => s.workspaces.find((w) => w.organizationId === orgId)?.policies) ?? [];
  const acks = useDemoStore((s) => s.policyAcks);
  return { items: policies, complete: true, acknowledged: (id) => acks.includes(id) };
}
function useApiPolicies(): PolicyList {
  const q = useScopedQuery((u, o) => hrQueries.policies(svc(), u, o));
  const me = useScopedQuery((u, o) => hrQueries.me(svc(), u, o));
  const pending = me.data ? new Set(me.data.policiesToAcknowledge.map((p) => p.id)) : null;
  return { items: q.data ?? [], complete: true, query: q, acknowledged: (id) => (pending ? !pending.has(id) : null) };
}
export const useHrPolicies: () => PolicyList = API ? useApiPolicies : useMockPolicies;

/** API mode: the signed-in person's own employment in the active organisation (resolved by the backend, never by name or email). */
export function useMyEmployment() {
  return useScopedQuery((u, o) => hrQueries.me(svc(), u, o));
}
/** API mode: one employee's documents (metadata only). */
export function useEmployeeDocuments(employeeId: string, enabled = true) {
  return useScopedQuery((u, o) => hrQueries.documents(svc(), u, o, employeeId), enabled && !!employeeId);
}

// ── permissions ───────────────────────────────────────────────────────────
function useApiCan(p: Permission): boolean {
  const auth = useOptionalAuth();
  return can(accessFromSession(auth?.session).roles as never, p);
}
export const useHrCan: (p: Permission) => boolean = API ? useApiCan : useCan;

// ── operations ────────────────────────────────────────────────────────────
export interface HrOps {
  addEmployee(input: EmployeeCreate): Promise<{ employeeId: string }>;
  updateEmployee(id: string, draft: Partial<EmployeeRecord>, saved: EmployeeRecord): Promise<void>;
  startOffboarding(id: string, lastDay: string): Promise<void>;
  completeOffboarding(id: string): Promise<void>;
  toggleLifecycleTask(employeeId: string, taskId: string, currentlyDone: boolean): Promise<void>;
  uploadDocument(employeeId: string, file: File, meta: { name: string; kind: EmployeeRecord['documents'][number]['kind'] }): Promise<void>;
  requestLeave(input: { employeeId: string; type: LeaveType; start: string; end: string; reason: string }): Promise<void>;
  decideLeave(id: string, decision: 'approved' | 'rejected' | 'cancelled', by: string): Promise<void>;
  clockIn(employeeId: string, status: 'present' | 'remote'): Promise<void>;
  updateReview(id: string, draft: PerformanceReview, saved: PerformanceReview): Promise<void>;
  savePolicy(orgId: string, draft: { id?: string; title: string; category: Policy['category']; body: string }): Promise<void>;
  acknowledgePolicy(id: string): Promise<void>;
  /** API only. */
  clockOut?(employeeId: string): Promise<void>;
  documentLink?(employeeId: string, documentId: string): Promise<string>;
  deleteDocument?(employeeId: string, documentId: string): Promise<void>;
  archivePolicy?(id: string): Promise<void>;
  createReviews?(cycle: string, employeeIds: string[]): Promise<void>;
}

function useMockHrOps(): HrOps {
  const hr = getService().hr;
  const orgId = useOrgId() ?? '';
  return {
    addEmployee: (i) => hr.addEmployee({ ...i, organizationId: orgId }),
    updateEmployee: (id, draft) => hr.updateEmployee(id, draft),
    startOffboarding: (id, d) => hr.startOffboarding(id, d),
    completeOffboarding: (id) => hr.completeOffboarding(id),
    toggleLifecycleTask: (e, t) => hr.toggleLifecycleTask(e, t),
    uploadDocument: (e, f, m) => hr.addDocument(e, { name: m.name || f.name, kind: m.kind, sizeKb: Math.round(f.size / 1024) }),
    requestLeave: (i) => hr.requestLeave({ ...i, days: 0 }),
    decideLeave: (id, d, by) => hr.decideLeave(id, d, by),
    clockIn: (e, s) => hr.clockIn(e, s),
    updateReview: (id, draft) => hr.updateReview(id, draft),
    savePolicy: (o, d) => hr.savePolicy(o, d),
    acknowledgePolicy: (id) => hr.acknowledgePolicy(id),
  };
}

const REVIEW_KEYS = ['status', 'rating', 'goals', 'strengths', 'improvements'] as const;

function useApiHrOps(): HrOps {
  const { auth, userId, orgId } = useScope();
  const qc = useQueryClient();
  const busy = useRef(new Set<string>());
  const createKey = useRef<string | null>(null);
  const write = async <R,>(key: string, scopes: string[], fn: (o: string) => Promise<R>): Promise<R> => {
    if (!orgId) throw new Error('No organisation selected.');
    if (busy.current.has(key)) throw new Error('This action is already in progress.');
    busy.current.add(key);
    try {
      return await fn(orgId);
    } catch (e) {
      if ((e as { category?: string })?.category === 'forbidden') void auth.refresh(); // access may have changed
      throw e;
    } finally {
      busy.current.delete(key);
      await Promise.all([...scopes, 'dashboard'].map((s) => qc.invalidateQueries({ queryKey: queryKeys.org('api', userId, orgId, s) })));
    }
  };
  const people = ['hr-employees', 'hr-employee', 'hr-structure', 'hr-me'];
  return {
    async addEmployee(input) {
      const problem = validateEmployeeCreate(input);
      if (problem) throw new Error(problem);
      createKey.current ??= globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
      try {
        const r = await write('employee:new', people, (o) => svc().createEmployee(o, input, { idempotencyKey: createKey.current! }));
        createKey.current = null;
        return r;
      } catch (e) {
        if (!isUncertainWrite(e)) createKey.current = null; // a manual retry after an uncertain outcome reuses the key
        throw e;
      }
    },
    async updateEmployee(id, draft, saved) {
      const patch = employeePatch(saved, draft);
      if (Object.keys(patch).length === 0) return;
      await write(`employee:${id}`, people, (o) => svc().updateEmployee(o, id, patch));
    },
    startOffboarding: async (id, lastDay) => void (await write(`offboard:${id}`, people, (o) => svc().startOffboarding(o, id, lastDay))),
    completeOffboarding: async (id) => void (await write(`offboard-done:${id}`, people, (o) => svc().completeOffboarding(o, id))),
    toggleLifecycleTask: async (e, t, done) => void (await write(`task:${e}:${t}`, people, (o) => svc().setLifecycleTask(o, e, t, !done))),
    async uploadDocument(e, file, meta) {
      const problem = validateHrDocument(file, config.hrDocumentUploadMaxBytes);
      if (problem) throw new Error(problem);
      await write(`doc:${e}:${file.name}`, ['hr-documents', 'hr-employee', 'hr-employees'], (o) => svc().uploadDocument(o, e, file, meta));
    },
    async requestLeave(input) {
      const problem = validateLeaveRequest(input);
      if (problem) throw new Error(problem);
      await write(`leave:${input.employeeId}:${input.start}`, ['hr-leave', 'hr-me'], (o) => svc().requestLeave(o, input));
    },
    decideLeave: async (id, d) => void (await write(`leave-decide:${id}`, ['hr-leave', 'hr-me', 'hr-employees'], (o) => svc().decideLeave(o, id, d))),
    clockIn: async (e, s) => void (await write(`clock:${e}`, ['hr-attendance'], (o) => svc().clockIn(o, e, s))),
    clockOut: async (e) => void (await write(`clock:${e}`, ['hr-attendance'], (o) => svc().clockOut(o, e))),
    async updateReview(id, draft, saved) {
      const patch: Record<string, unknown> = {};
      for (const k of REVIEW_KEYS) if (JSON.stringify(draft[k]) !== JSON.stringify(saved[k])) patch[k] = draft[k];
      if (Object.keys(patch).length === 0) return;
      await write(`review:${id}`, ['hr-reviews'], (o) => svc().updateReview(o, id, patch));
    },
    createReviews: async (cycle, ids) => void (await write(`reviews:${cycle}`, ['hr-reviews'], (o) => svc().createReviews(o, cycle, ids))),
    async savePolicy(_org, d) {
      const input = { title: d.title.trim(), category: d.category, body: d.body.trim() };
      if (!input.title || !input.body) throw new Error('A policy needs a title and text.');
      await write(`policy:${d.id ?? 'new'}`, ['hr-policies', 'hr-me'], (o) => (d.id ? svc().replacePolicy(o, d.id, input) : svc().createPolicy(o, input)));
    },
    archivePolicy: async (id) => void (await write(`policy-del:${id}`, ['hr-policies', 'hr-me'], (o) => svc().archivePolicy(o, id))),
    acknowledgePolicy: async (id) => void (await write(`ack:${id}`, ['hr-policies', 'hr-me'], (o) => svc().acknowledgePolicy(o, id))),
    documentLink: (e, d) => svc().documentLink(orgId, e, d),
    deleteDocument: async (e, d) => void (await write(`doc-del:${d}`, ['hr-documents', 'hr-employee', 'hr-employees'], (o) => svc().deleteDocument(o, e, d))),
  };
}
export const useHrOps: () => HrOps = API ? useApiHrOps : useMockHrOps;

export type { MyEmployment };
