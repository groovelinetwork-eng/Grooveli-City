'use client';

/**
 * Payroll source: focused, build-time mode-split hooks for the existing
 * payroll pages (same pattern as `hr-source.ts`). Mock pages keep the demo
 * store and its simulated calculations; API pages show only backend-calculated
 * figures and never fall back to demo records.
 *
 * API mode: keys carry user AND organisation (cleared on switch or sign-out);
 * the compensation list is read completely and flagged when partial; writes
 * are once-only per action, never retried, and followed by a re-read. Preview
 * creation uses an Idempotency-Key, and an uncertain outcome is reconciled by
 * re-reading that period's previews before anything is sent again.
 */
import { useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import type { CompensationRecord, CompensationStructure, PayComponent, PayrollAdjustment, PayrollPreview, PayslipPreview } from '@grooveli/frontend-domain';
import {
  accessFromSession,
  isUncertainWrite,
  newPayrollId,
  payrollQueries,
  queryKeys,
  validateAdjustment,
  validateComponent,
  validateCompensationUpdate,
  validatePeriod,
  validateStructure,
  type PayrollReportRow,
} from '@grooveli/frontend-domain/api';
import { config } from '@/lib/config';
import { useDemoStore } from '@/lib/store/store';
import { useOrgId } from '@/lib/store/org-hooks';
import { getService } from '@/lib/services';
import { useAuth } from '@/lib/auth/api-auth';
import { getPayrollService } from '@/lib/api/runtime';
import type { HrList } from '@/lib/hr-source';

const API = config.dataMode === 'api';
const svc = () => getPayrollService();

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

// ── reads ─────────────────────────────────────────────────────────────────
export const usePayCompensation: (enabled?: boolean) => HrList<CompensationRecord> = API
  ? (enabled = true) => {
      const q = useScopedQuery((u, o) => payrollQueries.compensation(svc(), u, o), enabled);
      return { items: q.data?.items ?? [], complete: q.data?.complete ?? true, query: q };
    }
  : () => ({ items: useDemoStore((s) => s.compensation), complete: true });

export const usePayComponents: () => HrList<PayComponent> = API
  ? () => {
      const q = useScopedQuery((u, o) => payrollQueries.components(svc(), u, o));
      return { items: q.data ?? [], complete: true, query: q };
    }
  : () => ({ items: useDemoStore((s) => s.payComponents), complete: true });

export const usePayStructures: () => HrList<CompensationStructure> = API
  ? () => {
      const q = useScopedQuery((u, o) => payrollQueries.structures(svc(), u, o));
      return { items: q.data ?? [], complete: true, query: q };
    }
  : () => ({ items: useDemoStore((s) => s.structures), complete: true });

export const usePayrollPreviews: (period?: string) => HrList<PayrollPreview> = API
  ? (period) => {
      const q = useScopedQuery((u, o) => payrollQueries.previews(svc(), u, o, period));
      const { orgId } = useScope();
      // Never show another organisation's run (e.g. a stale answer after a switch).
      return { items: (q.data ?? []).filter((p) => p.organizationId === orgId), complete: true, query: q };
    }
  : (period) => {
      const orgId = useOrgId();
      return { items: useDemoStore(useShallow((s) => s.payrollRuns.filter((r) => r.organizationId === orgId && (!period || r.period === period)))), complete: true };
    };

/** API mode: one payslip as the backend returns it (employees: own approved previews only). */
export function useApiPayslip(previewId: string, employeeId: string) {
  return useScopedQuery((u, o) => payrollQueries.payslip(svc(), u, o, previewId, employeeId), !!previewId && !!employeeId);
}
/** API mode: the backend's payroll report (approved previews by period and department). */
export function useApiPayrollReport(range: { from?: string; to?: string }) {
  return useScopedQuery((u, o) => payrollQueries.report(svc(), u, o, range));
}

// ── operations ────────────────────────────────────────────────────────────
export interface PayrollOps {
  updateCompensation(employeeId: string, baseMonthly: number, reason: string, structureId?: string | null): Promise<void>;
  savePayComponent(component: PayComponent): Promise<void>;
  setStructureComponents(structureId: string, componentIds: string[]): Promise<void>;
  preparePreview(organizationId: string, period: string, adjustments: PayrollAdjustment[]): Promise<PayrollPreview>;
  approvePreview(id: string): Promise<void>;
  discardPreview(id: string): Promise<void>;
  /** API only. */
  saveStructure?(structure: CompensationStructure): Promise<void>;
}

function useMockPayrollOps(): PayrollOps {
  const p = getService().payroll;
  return {
    updateCompensation: (id, base, reason) => p.updateCompensation(id, base, reason),
    savePayComponent: (c) => p.savePayComponent(c),
    setStructureComponents: (id, ids) => p.setStructureComponents(id, ids),
    preparePreview: (o, period, adj) => p.preparePreview(o, period, adj),
    approvePreview: (id) => p.approvePreview(id),
    discardPreview: (id) => p.discardPreview(id),
  };
}

function useApiPayrollOps(): PayrollOps {
  const { auth, userId, orgId } = useScope();
  const qc = useQueryClient();
  const busy = useRef(new Set<string>());
  const previewKey = useRef<{ period: string; key: string } | null>(null);
  const write = async <R,>(key: string, scopes: string[], fn: (o: string) => Promise<R>): Promise<R> => {
    if (!orgId) throw new Error('No organisation selected.');
    if (busy.current.has(key)) throw new Error('This action is already in progress.');
    busy.current.add(key);
    try {
      return await fn(orgId);
    } catch (e) {
      if ((e as { category?: string })?.category === 'forbidden') void auth.refresh();
      throw e;
    } finally {
      busy.current.delete(key);
      await Promise.all(scopes.map((s) => qc.invalidateQueries({ queryKey: queryKeys.org('api', userId, orgId, s) })));
    }
  };
  return {
    async updateCompensation(employeeId, baseMonthly, reason, structureId) {
      const update = { baseMonthly, reason, ...(structureId !== undefined ? { structureId } : {}) };
      const problem = validateCompensationUpdate(update);
      if (problem) throw new Error(problem);
      await write(`comp:${employeeId}`, ['pay-compensation'], (o) => svc().setCompensation(o, employeeId, update));
    },
    async savePayComponent(c) {
      const problem = validateComponent(c);
      if (problem) throw new Error(problem);
      await write(`component:${c.id}`, ['pay-components', 'pay-structures'], (o) => svc().saveComponent(o, c));
    },
    async saveStructure(s) {
      const problem = validateStructure(s);
      if (problem) throw new Error(problem);
      await write(`structure:${s.id}`, ['pay-structures'], (o) => svc().saveStructure(o, s));
    },
    setStructureComponents: async (id, ids) => void (await write(`structure-components:${id}`, ['pay-structures'], (o) => svc().setStructureComponents(o, id, ids))),
    async preparePreview(_org, period, adjustments) {
      const problem = validatePeriod(period) ?? adjustments.map(validateAdjustment).find(Boolean) ?? null;
      if (problem) throw new Error(problem);
      if (previewKey.current?.period !== period) previewKey.current = { period, key: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}` };
      const startedAt = new Date(Date.now() - 5_000).toISOString();
      const key = previewKey.current.key;
      try {
        const p = await write(`preview:${period}`, ['pay-previews'], (o) => svc().createPreview(o, period, adjustments, { idempotencyKey: key }));
        previewKey.current = null;
        return p;
      } catch (e) {
        if (!isUncertainWrite(e)) {
          previewKey.current = null;
          throw e;
        }
        // Uncertain: look for a draft created by this attempt before allowing another submission.
        const found = (await svc().listPreviews(orgId, period).catch(() => [] as PayrollPreview[])).find((p) => p.status === 'draft' && p.createdAt >= startedAt);
        if (found) {
          previewKey.current = null;
          return found;
        }
        throw e; // the key is kept, so a manual retry can't create a second preview
      }
    },
    approvePreview: async (id) => void (await write(`approve:${id}`, ['pay-previews', 'pay-report', 'hr-me'], (o) => svc().approvePreview(o, id))),
    discardPreview: async (id) => void (await write(`discard:${id}`, ['pay-previews'], (o) => svc().deletePreview(o, id))),
  };
}
export const usePayrollOps: () => PayrollOps = API ? useApiPayrollOps : useMockPayrollOps;

export { newPayrollId };
export type { PayrollReportRow, PayslipPreview };
export type PayQuery = UseQueryResult<unknown>;
