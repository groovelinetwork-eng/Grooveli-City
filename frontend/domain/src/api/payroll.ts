/**
 * Payroll and compensation (signed-in, API mode, organisation-scoped).
 *
 * Contract facts this module relies on:
 * - Money is whole naira (NGN) per month, as integers; percentages are 0–100.
 *   The only documented currency is NGN; amounts in any other currency are
 *   never mixed or converted.
 * - Payroll is a PREVIEW lifecycle only: `draft` → `approved-preview`. Every
 *   preview is `simulated: true` — no money moves and nothing is filed.
 * - The backend calculates every payslip and total; the frontend never does.
 * - Employees may read only their own payslip from an approved preview; the
 *   backend enforces this.
 * Writes are sent once and never retried; preview creation carries an
 * Idempotency-Key and uncertain outcomes are reconciled by re-reading the
 * period's previews.
 */
import type { CompensationRecord, CompensationStructure, PayComponent, PayrollAdjustment, PayrollPreview, PayslipPreview } from '../types';
import type { ApiClient } from './client';
import { adaptPage } from './adapters';
import { contractViolation } from './errors';
import { queryKeys, STALE_TIME } from './query';
import type { ApiSchemas, CallOptions } from './types';
import type { Complete } from './recruitment';

type Call = Pick<CallOptions, 'signal'>;
export type CompensationUpdate = ApiSchemas['CompensationUpdate'];
export interface PayrollReportRow {
  period: string;
  department: string;
  gross: number;
  deductions: number;
  net: number;
}

// ── money and validation ─────────────────────────────────────────────────
export const PAYROLL_CURRENCY = 'NGN' as const;
/** Whole-unit integers only (the contract's "whole naira"); never fractional or negative. */
export const isWholeAmount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
/** Formats an amount in its own currency; NGN uses the naira format, anything else is labelled, never converted. */
export function formatMoney(amount: number, currency: string = PAYROLL_CURRENCY): string {
  if (currency === 'NGN') return `₦${amount.toLocaleString('en-NG', { maximumFractionDigits: 0 })}`;
  return `${amount.toLocaleString('en', { maximumFractionDigits: 2 })} ${currency}`;
}
/** Sums whole-unit amounts exactly (integers are exact up to 2^53); refuses anything else. */
export function sumWhole(values: number[]): number | null {
  let total = 0;
  for (const v of values) {
    if (!isWholeAmount(v)) return null;
    total += v;
  }
  return Number.isSafeInteger(total) ? total : null;
}

export const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
export function validatePeriod(period: string): string | null {
  return PERIOD.test(period) ? null : 'Choose a pay period (month and year).';
}
export function validateComponent(c: PayComponent): string | null {
  if (!c.name.trim()) return 'Give the component a name.';
  if (c.calc.type === 'percent' && !(Number.isFinite(c.calc.value) && c.calc.value >= 0 && c.calc.value <= 100)) return 'A percentage must be between 0 and 100.';
  if (c.calc.type === 'fixed' && !isWholeAmount(c.calc.value)) return 'A fixed amount must be a whole naira amount, 0 or more.';
  return null;
}
export function validateStructure(s: { grade: string; minBase: number; maxBase: number }): string | null {
  if (!s.grade.trim()) return 'Give the grade a name.';
  if (!isWholeAmount(s.minBase) || !isWholeAmount(s.maxBase)) return 'Salary bands must be whole naira amounts.';
  if (s.maxBase < s.minBase) return 'The maximum must be at least the minimum.';
  return null;
}
export function validateCompensationUpdate(u: CompensationUpdate): string | null {
  if (!isWholeAmount(u.baseMonthly)) return 'Enter the base salary as a whole naira amount.';
  if (!u.reason.trim()) return 'Give a reason for the change (kept in the compensation history).';
  return null;
}
export function validateAdjustment(a: PayrollAdjustment): string | null {
  if (!a.employeeId) return 'Choose an employee.';
  if (!isWholeAmount(a.amount) || a.amount === 0) return 'Enter a whole naira amount above 0.';
  return null;
}
/** A new opaque id for client-created components and structures (PUT upsert). */
export const newPayrollId = (prefix: 'pc' | 'cs') => `${prefix}-${globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`}`;

// ── adapters ──────────────────────────────────────────────────────────────
const money = (n: unknown, op: string): number => {
  if (typeof n !== 'number' || !Number.isFinite(n)) throw contractViolation(op, 'Amount is not a number');
  return n;
};
export function adaptPayslip(p: ApiSchemas['PayslipPreview'], op: string): PayslipPreview {
  if (!p || typeof p.employeeId !== 'string' || !Array.isArray(p.lines)) throw contractViolation(op, 'Payslip is malformed');
  return {
    employeeId: p.employeeId,
    employeeName: p.employeeName,
    period: p.period,
    lines: p.lines.map((l) => ({ label: l.label, amount: money(l.amount, op), kind: l.kind })),
    gross: money(p.gross, op),
    totalDeductions: money(p.totalDeductions, op),
    net: money(p.net, op),
    warnings: [...(p.warnings ?? [])],
  } as PayslipPreview;
}
export function adaptPreview(p: ApiSchemas['PayrollPreview'], op: string): PayrollPreview {
  if (!p || typeof p.id !== 'string' || !p.totals || !Array.isArray(p.payslips)) throw contractViolation(op, 'Payroll preview is malformed');
  return {
    id: p.id,
    organizationId: p.organizationId,
    period: p.period,
    createdAt: p.createdAt,
    status: p.status,
    payslips: p.payslips.map((s) => adaptPayslip(s, op)),
    totals: { gross: money(p.totals.gross, op), deductions: money(p.totals.deductions, op), net: money(p.totals.net, op), headcount: p.totals.headcount },
    simulated: true,
  } as PayrollPreview;
}
function adaptCompensation(c: ApiSchemas['CompensationRecord'], op: string): CompensationRecord {
  if (!c || typeof c.employeeId !== 'string') throw contractViolation(op, 'Compensation record is malformed');
  return { ...c, baseMonthly: money(c.baseMonthly, op), history: (c.history ?? []).map((h) => ({ ...h, baseMonthly: money(h.baseMonthly, op) })) } as CompensationRecord;
}

export interface PayrollService {
  listCompensation(orgId: string, opts?: Call): Promise<Complete<CompensationRecord>>;
  setCompensation(orgId: string, employeeId: string, update: CompensationUpdate, opts?: Call): Promise<CompensationRecord>;
  listComponents(orgId: string, opts?: Call): Promise<PayComponent[]>;
  saveComponent(orgId: string, component: PayComponent, opts?: Call): Promise<PayComponent>;
  listStructures(orgId: string, opts?: Call): Promise<CompensationStructure[]>;
  saveStructure(orgId: string, structure: CompensationStructure, opts?: Call): Promise<CompensationStructure>;
  setStructureComponents(orgId: string, structureId: string, componentIds: string[], opts?: Call): Promise<CompensationStructure>;
  listPreviews(orgId: string, period?: string, opts?: Call): Promise<PayrollPreview[]>;
  createPreview(orgId: string, period: string, adjustments: PayrollAdjustment[], opts: Call & { idempotencyKey: string }): Promise<PayrollPreview>;
  approvePreview(orgId: string, previewId: string, opts?: Call): Promise<PayrollPreview>;
  deletePreview(orgId: string, previewId: string, opts?: Call): Promise<void>;
  getPayslip(orgId: string, previewId: string, employeeId: string, opts?: Call): Promise<PayslipPreview>;
  getReport(orgId: string, range?: { from?: string; to?: string }, opts?: Call): Promise<PayrollReportRow[]>;
}

const SCAN_PAGE = 100;
const SCAN_MAX_PAGES = 20;
const arr = <T>(v: T[] | null | undefined, op: string): T[] => {
  if (!Array.isArray(v)) throw contractViolation(op, 'Expected an array');
  return v;
};

export function createPayrollService(client: ApiClient): PayrollService {
  const W = { timeoutProfile: 'auth' as const };
  const org = (orgId: string) => ({ path: { orgId } });
  return {
    async listCompensation(orgId, opts = {}) {
      const op = 'GET /orgs/{orgId}/payroll/compensation';
      const items: CompensationRecord[] = [];
      let total = 0;
      for (let p = 1; p <= SCAN_MAX_PAGES; p++) {
        const page = adaptPage(await client.get('/orgs/{orgId}/payroll/compensation', { params: { ...org(orgId), query: { page: p, pageSize: SCAN_PAGE } }, signal: opts.signal }), (c) => adaptCompensation(c, op), op);
        items.push(...page.items);
        total = page.total;
        if (!page.hasNextPage) break;
      }
      return { items, total, complete: items.length >= total };
    },
    async setCompensation(orgId, employeeId, update, opts = {}) {
      const body = { baseMonthly: update.baseMonthly, reason: update.reason.trim(), ...(update.structureId !== undefined ? { structureId: update.structureId } : {}) };
      return adaptCompensation(await client.put('/orgs/{orgId}/payroll/compensation/{employeeId}', { params: { path: { orgId, employeeId } }, body, ...W, signal: opts.signal }), 'PUT …/compensation/{employeeId}');
    },
    async listComponents(orgId, opts = {}) {
      return arr(await client.get('/orgs/{orgId}/payroll/components', { params: org(orgId), signal: opts.signal }), 'GET …/components').map((c) => ({ ...c, calc: { ...c.calc } }));
    },
    async saveComponent(orgId, c, opts = {}) {
      const body = { id: c.id, name: c.name.trim(), kind: c.kind, calc: { type: c.calc.type, value: c.calc.value }, taxable: c.taxable };
      return { ...(await client.put('/orgs/{orgId}/payroll/components/{componentId}', { params: { path: { orgId, componentId: c.id } }, body, ...W, signal: opts.signal })) };
    },
    async listStructures(orgId, opts = {}) {
      return arr(await client.get('/orgs/{orgId}/payroll/structures', { params: org(orgId), signal: opts.signal }), 'GET …/structures').map((s) => ({ ...s, componentIds: [...s.componentIds] }));
    },
    async saveStructure(orgId, s, opts = {}) {
      const body = { grade: s.grade.trim(), minBase: s.minBase, maxBase: s.maxBase, componentIds: [...s.componentIds] };
      return { ...(await client.put('/orgs/{orgId}/payroll/structures/{structureId}', { params: { path: { orgId, structureId: s.id } }, body, ...W, signal: opts.signal })) };
    },
    async setStructureComponents(orgId, structureId, componentIds, opts = {}) {
      return { ...(await client.put('/orgs/{orgId}/payroll/structures/{structureId}/components', { params: { path: { orgId, structureId } }, body: { componentIds }, ...W, signal: opts.signal })) };
    },
    async listPreviews(orgId, period, opts = {}) {
      const op = 'GET /orgs/{orgId}/payroll/previews';
      return arr(await client.get('/orgs/{orgId}/payroll/previews', { params: { ...org(orgId), query: period ? { period } : {} }, signal: opts.signal }), op).map((p) => adaptPreview(p, op));
    },
    async createPreview(orgId, period, adjustments, opts) {
      await client.ensureReady({ signal: opts.signal });
      const r = await client.post('/orgs/{orgId}/payroll/previews', { params: org(orgId), body: { period, adjustments }, idempotencyKey: opts.idempotencyKey, timeoutProfile: 'transfer', signal: opts.signal });
      return adaptPreview(r, 'POST …/previews');
    },
    async approvePreview(orgId, previewId, opts = {}) {
      return adaptPreview(await client.post('/orgs/{orgId}/payroll/previews/{previewId}/approve', { params: { path: { orgId, previewId } }, ...W, signal: opts.signal }), 'POST …/approve');
    },
    async deletePreview(orgId, previewId, opts = {}) {
      await client.delete('/orgs/{orgId}/payroll/previews/{previewId}', { params: { path: { orgId, previewId } }, ...W, signal: opts.signal });
    },
    async getPayslip(orgId, previewId, employeeId, opts = {}) {
      return adaptPayslip(await client.get('/orgs/{orgId}/payroll/previews/{previewId}/payslips/{employeeId}', { params: { path: { orgId, previewId, employeeId } }, signal: opts.signal }), 'GET …/payslips/{employeeId}');
    },
    async getReport(orgId, range = {}, opts = {}) {
      const op = 'GET …/payroll/reports';
      return arr(await client.get('/orgs/{orgId}/payroll/reports', { params: { ...org(orgId), query: range }, signal: opts.signal }), op).map((r) => ({ period: r.period, department: r.department, gross: money(r.gross, op), deductions: money(r.deductions, op), net: money(r.net, op) }));
    },
  };
}

const k = (u: string, o: string, resource: string, params?: object) => queryKeys.org('api', u, o, resource, params);
export const payrollQueries = {
  compensation: (svc: PayrollService, u: string, o: string) => ({ queryKey: k(u, o, 'pay-compensation'), queryFn: ({ signal }: { signal: AbortSignal }) => svc.listCompensation(o, { signal }), staleTime: STALE_TIME.private }),
  components: (svc: PayrollService, u: string, o: string) => ({ queryKey: k(u, o, 'pay-components'), queryFn: ({ signal }: { signal: AbortSignal }) => svc.listComponents(o, { signal }), staleTime: STALE_TIME.private }),
  structures: (svc: PayrollService, u: string, o: string) => ({ queryKey: k(u, o, 'pay-structures'), queryFn: ({ signal }: { signal: AbortSignal }) => svc.listStructures(o, { signal }), staleTime: STALE_TIME.private }),
  previews: (svc: PayrollService, u: string, o: string, period?: string) => ({ queryKey: k(u, o, 'pay-previews', period ? { period } : undefined), queryFn: ({ signal }: { signal: AbortSignal }) => svc.listPreviews(o, period, { signal }), staleTime: STALE_TIME.private }),
  payslip: (svc: PayrollService, u: string, o: string, previewId: string, employeeId: string) => ({ queryKey: k(u, o, 'pay-payslip', { previewId, employeeId }), queryFn: ({ signal }: { signal: AbortSignal }) => svc.getPayslip(o, previewId, employeeId, { signal }), staleTime: STALE_TIME.private }),
  report: (svc: PayrollService, u: string, o: string, range: { from?: string; to?: string }) => ({ queryKey: k(u, o, 'pay-report', range), queryFn: ({ signal }: { signal: AbortSignal }) => svc.getReport(o, range, { signal }), staleTime: STALE_TIME.private }),
};
