/**
 * Human resources (signed-in, API mode, organisation-scoped): employees and
 * lifecycle, structure, documents, attendance, leave, performance reviews,
 * policies and employee self-service.
 *
 * - The backend authorises and scopes every call (managers see their direct
 *   reports, employees themselves; directory rows are trimmed for viewers
 *   without hr.records.manage). The frontend never widens that view.
 * - Lists used for totals are read completely (bounded) and say so.
 * - Writes are sent once and never retried; employee creation carries an
 *   Idempotency-Key. Document download links are fetched on demand only.
 */
import type { AttendanceEntry, EmployeeDocument, EmployeeRecord, LeaveRequest, LeaveType, LifecycleTask, PerformanceReview, Policy } from '../types';
import type { ApiClient } from './client';
import { adaptPage } from './adapters';
import { contractViolation } from './errors';
import { queryKeys, STALE_TIME } from './query';
import type { ApiSchemas, CallOptions } from './types';
import type { Complete } from './recruitment';

type Call = Pick<CallOptions, 'signal'>;
export type EmployeeCreate = ApiSchemas['EmployeeCreate'];
export type EmployeePatch = ApiSchemas['EmployeePatch'];
export type ReviewPatch = ApiSchemas['PerformanceReviewPatch'];
export type PolicyInput = ApiSchemas['PolicyInput'];
export interface OrgStructure {
  departments: { id: string; name: string; headEmployeeId: string | null; responsibilities: string; locationId: string | null }[];
  locations: { id: string; name: string; city: string; address: string; headcountCapacity: number }[];
  employees: { id: string; name: string; title: string; managerId: string | null; departmentId: string }[];
}
export interface MyEmployment {
  record: EmployeeRecord;
  leaveBalance: Partial<Record<LeaveType, number>>;
  leave: LeaveRequest[];
  policiesToAcknowledge: Policy[];
  /** References to this employee's approved payslip previews (details via the authorised payslip endpoint). */
  payslips: { previewId: string; period: string }[];
}
export interface EmployeeSearch {
  q?: string;
  departmentId?: string;
  locationId?: string;
  status?: EmployeeRecord['status'];
}
export interface DateRange {
  employeeId?: string;
  from?: string;
  to?: string;
}

// ── rules mirrored from the contract ──────────────────────────────────────
/** Lifecycle actions the backend offers per status. */
export function employeeLifecycleActions(status: EmployeeRecord['status']): ('start-offboarding' | 'complete-offboarding')[] {
  if (status === 'offboarding') return ['complete-offboarding'];
  if (status === 'exited') return [];
  return ['start-offboarding'];
}
/** Review stages in the backend's order; a review moves one stage forward at a time. */
export const REVIEW_STAGES: readonly PerformanceReview['status'][] = ['not-started', 'self-review', 'manager-review', 'calibrated', 'shared'];
export const nextReviewStage = (s: PerformanceReview['status']) => REVIEW_STAGES[REVIEW_STAGES.indexOf(s) + 1] ?? null;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export function validateEmployeeCreate(e: EmployeeCreate): string | null {
  if (!e.name.trim()) return 'Enter the employee’s name.';
  if (!e.title.trim()) return 'Enter a job title.';
  if (!EMAIL.test(e.email.trim())) return 'Enter a valid work email.';
  if (!e.departmentId) return 'Choose a department.';
  if (!e.locationId) return 'Choose a location.';
  if (!DATE.test(e.startDate)) return 'Choose a start date.';
  if (!Number.isFinite(e.baseMonthly) || e.baseMonthly < 0) return 'Enter the base monthly pay (₦, 0 or more).';
  return null;
}
export function validateLeaveRequest(r: { start: string; end: string; reason: string }): string | null {
  if (!DATE.test(r.start) || !DATE.test(r.end)) return 'Choose start and end dates.';
  if (r.end < r.start) return 'The end date must be on or after the start date.';
  if (r.reason.length > 1000) return 'Keep the reason under 1,000 characters.';
  return null;
}

const PATCH_KEYS = ['name', 'title', 'departmentId', 'locationId', 'managerId', 'email', 'startDate', 'employmentType', 'publicDirectory', 'emergencyContact'] as const;
/** Only documented, changed fields (compensation, status and documents are never part of a profile patch). */
export function employeePatch(saved: Partial<EmployeeRecord>, draft: Partial<EmployeeRecord>): EmployeePatch {
  const out: Record<string, unknown> = {};
  for (const k of PATCH_KEYS) {
    if (!(k in draft)) continue;
    if (JSON.stringify(draft[k]) !== JSON.stringify(saved[k])) out[k] = draft[k];
  }
  return out as EmployeePatch;
}

// ── HR documents ──────────────────────────────────────────────────────────
export const HR_DOC_BACKEND_MAX_BYTES = 10 * 1024 * 1024;
/** Default effective limit: Vercel accepts ~4.5 MB request bodies including multipart overhead. */
export const HR_DOC_DEFAULT_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;
export const HR_DOC_TYPES: Readonly<Record<string, string>> = {
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
};
export function effectiveHrDocLimit(configured?: number | null): number {
  const n = Number(configured);
  return Number.isFinite(n) && n > 0 ? Math.min(n, HR_DOC_BACKEND_MAX_BYTES) : HR_DOC_DEFAULT_UPLOAD_MAX_BYTES;
}
export function validateHrDocument(file: { name: string; size: number; type: string }, maxBytes: number): string | null {
  const ext = file.name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? '';
  const okExt = ['.pdf', '.png', '.jpg', '.jpeg', '.docx'].includes(ext);
  if (!okExt || (file.type && !(file.type in HR_DOC_TYPES))) return 'Upload a PDF, Word (.docx), PNG or JPEG file.';
  if (file.size === 0) return 'This file is empty.';
  if (file.size > maxBytes) return `Files must be ${(maxBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB or smaller.`;
  return null;
}

const SCAN_PAGE = 100;
const SCAN_MAX_PAGES = 20;

export interface HrService {
  listEmployees(orgId: string, search?: EmployeeSearch, opts?: Call): Promise<Complete<EmployeeRecord>>;
  getEmployee(orgId: string, employeeId: string, opts?: Call): Promise<EmployeeRecord>;
  createEmployee(orgId: string, input: EmployeeCreate, opts: Call & { idempotencyKey: string }): Promise<{ employeeId: string }>;
  updateEmployee(orgId: string, employeeId: string, patch: EmployeePatch, opts?: Call): Promise<EmployeeRecord>;
  startOffboarding(orgId: string, employeeId: string, lastDay: string, opts?: Call): Promise<EmployeeRecord>;
  completeOffboarding(orgId: string, employeeId: string, opts?: Call): Promise<EmployeeRecord>;
  setLifecycleTask(orgId: string, employeeId: string, taskId: string, done: boolean, opts?: Call): Promise<LifecycleTask>;
  listDocuments(orgId: string, employeeId: string, opts?: Call): Promise<EmployeeDocument[]>;
  uploadDocument(orgId: string, employeeId: string, file: File, meta: { kind: EmployeeDocument['kind']; name: string }, opts?: Call): Promise<EmployeeDocument>;
  documentLink(orgId: string, employeeId: string, documentId: string, opts?: Call): Promise<string>;
  deleteDocument(orgId: string, employeeId: string, documentId: string, opts?: Call): Promise<void>;
  getStructure(orgId: string, opts?: Call): Promise<OrgStructure>;
  listLeave(orgId: string, range?: DateRange & { status?: LeaveRequest['status'] }, opts?: Call): Promise<Complete<LeaveRequest>>;
  requestLeave(orgId: string, input: { employeeId: string; type: LeaveType; start: string; end: string; reason: string }, opts?: Call): Promise<LeaveRequest>;
  decideLeave(orgId: string, leaveId: string, decision: 'approved' | 'rejected' | 'cancelled', opts?: Call): Promise<LeaveRequest>;
  listAttendance(orgId: string, range?: DateRange, opts?: Call): Promise<Complete<AttendanceEntry>>;
  /** For the caller's own employee record (the backend rejects anyone else's). */
  clockIn(orgId: string, employeeId: string, status: 'present' | 'remote', opts?: Call): Promise<AttendanceEntry>;
  clockOut(orgId: string, employeeId: string, opts?: Call): Promise<AttendanceEntry>;
  listReviews(orgId: string, q?: { cycle?: string; employeeId?: string }, opts?: Call): Promise<PerformanceReview[]>;
  createReviews(orgId: string, cycle: string, employeeIds: string[], opts?: Call): Promise<PerformanceReview[]>;
  updateReview(orgId: string, reviewId: string, patch: ReviewPatch, opts?: Call): Promise<PerformanceReview>;
  listPolicies(orgId: string, opts?: Call): Promise<Policy[]>;
  createPolicy(orgId: string, input: PolicyInput, opts?: Call): Promise<Policy>;
  replacePolicy(orgId: string, policyId: string, input: PolicyInput, opts?: Call): Promise<Policy>;
  archivePolicy(orgId: string, policyId: string, opts?: Call): Promise<void>;
  acknowledgePolicy(orgId: string, policyId: string, opts?: Call): Promise<void>;
  myEmployment(orgId: string, opts?: Call): Promise<MyEmployment>;
}

const arr = <T>(v: T[] | null | undefined, op: string): T[] => {
  if (!Array.isArray(v)) throw contractViolation(op, 'Expected an array');
  return v;
};
export function adaptEmployee(e: ApiSchemas['EmployeeRecord'], op: string): EmployeeRecord {
  if (!e || typeof e.id !== 'string' || typeof e.organizationId !== 'string') throw contractViolation(op, 'Employee is malformed');
  return {
    ...e,
    managerId: e.managerId ?? null,
    documents: (e.documents ?? []).map((d) => ({ ...d })),
    lifecycleTasks: (e.lifecycleTasks ?? []).map((t) => ({ ...t })),
    emergencyContact: e.emergencyContact ?? '',
  } as EmployeeRecord;
}

export function createHrService(client: ApiClient): HrService {
  const W = { timeoutProfile: 'auth' as const };
  const org = (orgId: string) => ({ path: { orgId } });
  const emp = (orgId: string, employeeId: string) => ({ path: { orgId, employeeId } });
  async function readAll<T, D>(fetchPage: (page: number) => Promise<{ items: D[]; total: number; page: number; pageSize: number }>, adapt: (d: D) => T, op: string): Promise<Complete<T>> {
    const items: T[] = [];
    let total = 0;
    for (let p = 1; p <= SCAN_MAX_PAGES; p++) {
      const page = adaptPage(await fetchPage(p), adapt, op);
      items.push(...page.items);
      total = page.total;
      if (!page.hasNextPage) break;
    }
    return { items, total, complete: items.length >= total };
  }
  return {
    listEmployees(orgId, search = {}, opts = {}) {
      const op = 'GET /orgs/{orgId}/hr/employees';
      return readAll((page) => client.get('/orgs/{orgId}/hr/employees', { params: { ...org(orgId), query: { ...search, page, pageSize: SCAN_PAGE } }, signal: opts.signal }), (e) => adaptEmployee(e, op), op);
    },
    async getEmployee(orgId, employeeId, opts = {}) {
      return adaptEmployee(await client.get('/orgs/{orgId}/hr/employees/{employeeId}', { params: emp(orgId, employeeId), signal: opts.signal }), 'GET …/employees/{id}');
    },
    async createEmployee(orgId, input, opts) {
      await client.ensureReady({ signal: opts.signal });
      const r = await client.post('/orgs/{orgId}/hr/employees', { params: org(orgId), body: { ...input, email: input.email.trim().toLowerCase(), name: input.name.trim(), title: input.title.trim() }, idempotencyKey: opts.idempotencyKey, ...W, signal: opts.signal });
      const id = (r as { employeeId?: string } | null)?.employeeId;
      if (typeof id !== 'string') throw contractViolation('POST …/employees', 'No employee id');
      return { employeeId: id };
    },
    async updateEmployee(orgId, employeeId, patch, opts = {}) {
      return adaptEmployee(await client.patch('/orgs/{orgId}/hr/employees/{employeeId}', { params: emp(orgId, employeeId), body: patch, ...W, signal: opts.signal }), 'PATCH …/employees/{id}');
    },
    async startOffboarding(orgId, employeeId, lastDay, opts = {}) {
      return adaptEmployee(await client.post('/orgs/{orgId}/hr/employees/{employeeId}/offboarding', { params: emp(orgId, employeeId), body: { lastDay }, ...W, signal: opts.signal }), 'POST …/offboarding');
    },
    async completeOffboarding(orgId, employeeId, opts = {}) {
      return adaptEmployee(await client.post('/orgs/{orgId}/hr/employees/{employeeId}/offboarding/complete', { params: emp(orgId, employeeId), ...W, signal: opts.signal }), 'POST …/offboarding/complete');
    },
    async setLifecycleTask(orgId, employeeId, taskId, done, opts = {}) {
      return { ...(await client.put('/orgs/{orgId}/hr/employees/{employeeId}/tasks/{taskId}', { params: { path: { orgId, employeeId, taskId } }, body: { done }, ...W, signal: opts.signal })) };
    },
    async listDocuments(orgId, employeeId, opts = {}) {
      return arr(await client.get('/orgs/{orgId}/hr/employees/{employeeId}/documents', { params: emp(orgId, employeeId), signal: opts.signal }), 'GET …/documents').map((d) => ({ ...d }));
    },
    async uploadDocument(orgId, employeeId, file, meta, opts = {}) {
      await client.ensureReady({ signal: opts.signal });
      const form = new FormData();
      form.append('kind', meta.kind);
      form.append('name', meta.name.trim() || file.name);
      form.append('file', file, file.name);
      return { ...(await client.post('/orgs/{orgId}/hr/employees/{employeeId}/documents', { params: emp(orgId, employeeId), body: form, timeoutProfile: 'transfer', signal: opts.signal })) };
    },
    async documentLink(orgId, employeeId, documentId, opts = {}) {
      const r = await client.get('/orgs/{orgId}/hr/employees/{employeeId}/documents/{documentId}', { params: { path: { orgId, employeeId, documentId } }, signal: opts.signal });
      if (typeof r?.downloadUrl !== 'string' || !/^https?:\/\//.test(r.downloadUrl)) throw contractViolation('GET …/documents/{id}', 'Download URL is missing');
      return r.downloadUrl;
    },
    async deleteDocument(orgId, employeeId, documentId, opts = {}) {
      await client.delete('/orgs/{orgId}/hr/employees/{employeeId}/documents/{documentId}', { params: { path: { orgId, employeeId, documentId } }, ...W, signal: opts.signal });
    },
    async getStructure(orgId, opts = {}) {
      const s = await client.get('/orgs/{orgId}/structure', { params: org(orgId), signal: opts.signal });
      if (!s || !Array.isArray(s.employees)) throw contractViolation('GET /orgs/{orgId}/structure', 'Structure is malformed');
      return { departments: s.departments.map((d) => ({ ...d })), locations: s.locations.map((l) => ({ ...l })), employees: s.employees.map((e) => ({ ...e, managerId: e.managerId ?? null })) };
    },
    listLeave(orgId, range = {}, opts = {}) {
      const op = 'GET /orgs/{orgId}/hr/leave';
      return readAll((page) => client.get('/orgs/{orgId}/hr/leave', { params: { ...org(orgId), query: { ...range, page, pageSize: SCAN_PAGE } }, signal: opts.signal }), (l) => ({ ...l }) as LeaveRequest, op);
    },
    async requestLeave(orgId, input, opts = {}) {
      await client.ensureReady({ signal: opts.signal });
      return { ...(await client.post('/orgs/{orgId}/hr/leave', { params: org(orgId), body: { ...input, reason: input.reason.trim() }, ...W, signal: opts.signal })) } as LeaveRequest;
    },
    async decideLeave(orgId, leaveId, decision, opts = {}) {
      return { ...(await client.post('/orgs/{orgId}/hr/leave/{leaveId}/decision', { params: { path: { orgId, leaveId } }, body: { decision }, ...W, signal: opts.signal })) } as LeaveRequest;
    },
    listAttendance(orgId, range = {}, opts = {}) {
      const op = 'GET /orgs/{orgId}/hr/attendance';
      return readAll((page) => client.get('/orgs/{orgId}/hr/attendance', { params: { ...org(orgId), query: { ...range, page, pageSize: SCAN_PAGE } }, signal: opts.signal }), (a) => ({ ...a }), op);
    },
    async clockIn(orgId, employeeId, status, opts = {}) {
      return { ...(await client.post('/orgs/{orgId}/hr/attendance/clock-in', { params: org(orgId), body: { employeeId, status }, ...W, signal: opts.signal })) };
    },
    async clockOut(orgId, employeeId, opts = {}) {
      return { ...(await client.post('/orgs/{orgId}/hr/attendance/clock-out', { params: org(orgId), body: { employeeId }, ...W, signal: opts.signal })) };
    },
    async listReviews(orgId, q = {}, opts = {}) {
      return arr(await client.get('/orgs/{orgId}/hr/reviews', { params: { ...org(orgId), query: q }, signal: opts.signal }), 'GET …/reviews').map((r) => ({ ...r, goals: r.goals.map((g) => ({ ...g })) }));
    },
    async createReviews(orgId, cycle, employeeIds, opts = {}) {
      return arr(await client.post('/orgs/{orgId}/hr/reviews', { params: org(orgId), body: { cycle, employeeIds }, ...W, signal: opts.signal }), 'POST …/reviews').map((r) => ({ ...r }));
    },
    async updateReview(orgId, reviewId, patch, opts = {}) {
      return { ...(await client.patch('/orgs/{orgId}/hr/reviews/{reviewId}', { params: { path: { orgId, reviewId } }, body: patch, ...W, signal: opts.signal })) };
    },
    async listPolicies(orgId, opts = {}) {
      return arr(await client.get('/orgs/{orgId}/hr/policies', { params: org(orgId), signal: opts.signal }), 'GET …/policies').map((p) => ({ ...p }));
    },
    async createPolicy(orgId, input, opts = {}) {
      return { ...(await client.post('/orgs/{orgId}/hr/policies', { params: org(orgId), body: input, ...W, signal: opts.signal })) };
    },
    async replacePolicy(orgId, policyId, input, opts = {}) {
      return { ...(await client.put('/orgs/{orgId}/hr/policies/{policyId}', { params: { path: { orgId, policyId } }, body: input, ...W, signal: opts.signal })) };
    },
    async archivePolicy(orgId, policyId, opts = {}) {
      await client.delete('/orgs/{orgId}/hr/policies/{policyId}', { params: { path: { orgId, policyId } }, ...W, signal: opts.signal });
    },
    async acknowledgePolicy(orgId, policyId, opts = {}) {
      await client.post('/orgs/{orgId}/hr/policies/{policyId}/acknowledge', { params: { path: { orgId, policyId } }, ...W, signal: opts.signal });
    },
    async myEmployment(orgId, opts = {}) {
      const r = await client.get('/me/employee', { params: { query: { orgId } }, signal: opts.signal });
      if (!r?.record) throw contractViolation('GET /me/employee', 'No employment record');
      return {
        record: adaptEmployee(r.record, 'GET /me/employee'),
        leaveBalance: { ...(r.leaveBalance ?? {}) },
        leave: (r.leave ?? []).map((l) => ({ ...l })),
        policiesToAcknowledge: (r.policiesToAcknowledge ?? []).map((p) => ({ ...p })),
        payslips: (r.payslips ?? []).map((p) => ({ previewId: p.previewId, period: p.period })),
      };
    },
  };
}

/** Organisation-scoped query factories (user AND organisation in every key). */
const k = (userId: string, orgId: string, resource: string, params?: object) => queryKeys.org('api', userId, orgId, resource, params);
export const hrQueries = {
  employees: (svc: HrService, u: string, o: string, s: EmployeeSearch = {}) => ({ queryKey: k(u, o, 'hr-employees', s), queryFn: ({ signal }: { signal: AbortSignal }) => svc.listEmployees(o, s, { signal }), staleTime: STALE_TIME.private }),
  employee: (svc: HrService, u: string, o: string, id: string) => ({ queryKey: k(u, o, 'hr-employee', { id }), queryFn: ({ signal }: { signal: AbortSignal }) => svc.getEmployee(o, id, { signal }), staleTime: STALE_TIME.private }),
  documents: (svc: HrService, u: string, o: string, id: string) => ({ queryKey: k(u, o, 'hr-documents', { id }), queryFn: ({ signal }: { signal: AbortSignal }) => svc.listDocuments(o, id, { signal }), staleTime: STALE_TIME.private }),
  structure: (svc: HrService, u: string, o: string) => ({ queryKey: k(u, o, 'hr-structure'), queryFn: ({ signal }: { signal: AbortSignal }) => svc.getStructure(o, { signal }), staleTime: STALE_TIME.private }),
  leave: (svc: HrService, u: string, o: string, r: DateRange = {}) => ({ queryKey: k(u, o, 'hr-leave', r), queryFn: ({ signal }: { signal: AbortSignal }) => svc.listLeave(o, r, { signal }), staleTime: STALE_TIME.private }),
  attendance: (svc: HrService, u: string, o: string, r: DateRange = {}) => ({ queryKey: k(u, o, 'hr-attendance', r), queryFn: ({ signal }: { signal: AbortSignal }) => svc.listAttendance(o, r, { signal }), staleTime: STALE_TIME.private }),
  reviews: (svc: HrService, u: string, o: string) => ({ queryKey: k(u, o, 'hr-reviews'), queryFn: ({ signal }: { signal: AbortSignal }) => svc.listReviews(o, {}, { signal }), staleTime: STALE_TIME.private }),
  policies: (svc: HrService, u: string, o: string) => ({ queryKey: k(u, o, 'hr-policies'), queryFn: ({ signal }: { signal: AbortSignal }) => svc.listPolicies(o, { signal }), staleTime: STALE_TIME.private }),
  me: (svc: HrService, u: string, o: string) => ({ queryKey: k(u, o, 'hr-me'), queryFn: ({ signal }: { signal: AbortSignal }) => svc.myEmployment(o, { signal }), staleTime: STALE_TIME.private }),
};
