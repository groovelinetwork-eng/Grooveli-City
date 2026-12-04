import { describe, expect, it, vi } from 'vitest';
import {
  createApiClient,
  createPayrollService,
  formatMoney,
  isWholeAmount,
  payrollQueries,
  sumWhole,
  validateAdjustment,
  validateComponent,
  validateCompensationUpdate,
  validatePeriod,
  validateStructure,
} from '../src/api';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown, status = 200) => json({ success: true, data, message: 'OK' }, status);
function backend(handler: (key: string, init: RequestInit, url: URL) => Response) {
  const calls: { key: string; init: RequestInit; url: URL }[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://x');
    const key = `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`;
    if (key === 'GET /health') return ok({ status: 'ok' });
    calls.push({ key, init, url });
    return handler(key, init, url);
  }) as unknown as typeof globalThis.fetch;
  return { svc: createPayrollService(createApiClient({ baseUrl: '/api/v1', fetch })), calls };
}
const slip = { employeeId: 'e1', employeeName: 'Grace', period: '2026-11', lines: [{ label: 'Base', amount: 450000, kind: 'earning' }, { label: 'Pension', amount: 36000, kind: 'deduction' }], gross: 450000, totalDeductions: 36000, net: 414000, warnings: [] };
const preview = (over: Record<string, unknown> = {}) => ({ id: 'pv1', organizationId: 'o1', period: '2026-11', createdAt: '2026-11-30T10:00:00.000Z', status: 'draft', payslips: [slip], totals: { gross: 450000, deductions: 36000, net: 414000, headcount: 1 }, simulated: true, ...over });

describe('money and validation', () => {
  it('keeps whole-naira integers exact, formats in the record currency, never converts', () => {
    expect(isWholeAmount(450000)).toBe(true);
    expect(isWholeAmount(450000.5)).toBe(false);
    expect(isWholeAmount(-1)).toBe(false);
    expect(formatMoney(1234567)).toBe('₦1,234,567');
    expect(formatMoney(100, 'USD')).toBe('100 USD');
    expect(sumWhole([9007199254740990, 1])).toBe(9007199254740991);
    expect(sumWhole([1, 0.1])).toBeNull(); // never sums non-whole amounts
    expect(sumWhole([Number.MAX_SAFE_INTEGER, 1])).toBeNull(); // nor beyond exact integer range
  });

  it('validates periods, components, structures, compensation and adjustments as the contract defines', () => {
    expect(validatePeriod('2026-11')).toBeNull();
    expect(validatePeriod('2026-13')).toMatch(/period/);
    expect(validateComponent({ id: 'c', name: 'Pension', kind: 'deduction', calc: { type: 'percent', value: 101 }, taxable: false })).toMatch(/0 and 100/);
    expect(validateComponent({ id: 'c', name: 'Transport', kind: 'allowance', calc: { type: 'fixed', value: 1.5 }, taxable: true })).toMatch(/whole naira/);
    expect(validateStructure({ grade: 'G1', minBase: 500, maxBase: 100 })).toMatch(/maximum/);
    expect(validateCompensationUpdate({ baseMonthly: 400000, reason: ' ' })).toMatch(/reason/);
    expect(validateCompensationUpdate({ baseMonthly: 400000.5, reason: 'x' })).toMatch(/whole naira/);
    expect(validateAdjustment({ employeeId: 'e1', kind: 'bonus', label: 'x', amount: 0 })).toMatch(/above 0/);
  });
});

describe('payroll service', () => {
  it('adapts previews with backend totals untouched and always simulated', async () => {
    const { svc, calls } = backend(() => ok([preview()]));
    const [p] = await svc.listPreviews('o1', '2026-11');
    expect(p).toMatchObject({ simulated: true, status: 'draft', totals: { gross: 450000, deductions: 36000, net: 414000 } });
    expect(p!.payslips[0]!.net).toBe(414000);
    expect(calls[0]!.url.searchParams.get('period')).toBe('2026-11');
  });

  it('creates a preview once with an idempotency key; a duplicate approved period (409) is surfaced, not retried', async () => {
    const { svc, calls } = backend(() => ok(preview(), 201));
    await svc.createPreview('o1', '2026-11', [{ employeeId: 'e1', kind: 'bonus', label: 'Bonus', amount: 50000 }], { idempotencyKey: 'k1' });
    expect(new Headers(calls[0]!.init.headers).get('Idempotency-Key')).toBe('k1');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ period: '2026-11', adjustments: [{ employeeId: 'e1', kind: 'bonus', label: 'Bonus', amount: 50000 }] });
    const dup = backend(() => json({ success: false, message: 'An approved preview already exists for this period', error: { code: 'CONFLICT' } }, 409));
    await expect(dup.svc.createPreview('o1', '2026-11', [], { idempotencyKey: 'k2' })).rejects.toMatchObject({ category: 'conflict', message: 'An approved preview already exists for this period' });
    expect(dup.calls).toHaveLength(1);
  });

  it('sends compensation changes with reason and optional structure; components and structures use PUT with their ids', async () => {
    const { svc, calls } = backend((key) => (key.includes('/compensation/') ? ok({ employeeId: 'e1', structureId: 's1', baseMonthly: 500000, currency: 'NGN', effectiveFrom: 'x', bankOnFile: true, history: [] }) : key.includes('/components/') ? ok({ id: 'pc-1', name: 'Transport', kind: 'allowance', calc: { type: 'fixed', value: 20000 }, taxable: true }) : ok({ id: 'cs-1', grade: 'G1', minBase: 1, maxBase: 2, componentIds: [] })));
    await svc.setCompensation('o1', 'e1', { baseMonthly: 500000, reason: ' Promotion ', structureId: 's1' });
    await svc.saveComponent('o1', { id: 'pc-1', name: 'Transport', kind: 'allowance', calc: { type: 'fixed', value: 20000 }, taxable: true });
    await svc.saveStructure('o1', { id: 'cs-1', grade: 'G1', minBase: 1, maxBase: 2, componentIds: [] });
    expect(calls.map((c) => c.key)).toEqual(['PUT /orgs/o1/payroll/compensation/e1', 'PUT /orgs/o1/payroll/components/pc-1', 'PUT /orgs/o1/payroll/structures/cs-1']);
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ baseMonthly: 500000, reason: 'Promotion', structureId: 's1' });
  });

  it("an employee asking for someone else's payslip gets the backend's refusal", async () => {
    const { svc } = backend(() => json({ success: false, message: 'You can only see your own payslip', error: { code: 'FORBIDDEN' } }, 403));
    await expect(svc.getPayslip('o1', 'pv1', 'e2')).rejects.toMatchObject({ category: 'forbidden' });
  });

  it('reads all compensation pages and keys payroll data by user and organisation', async () => {
    const { svc } = backend((_k, _i, url) => ok({ items: [{ employeeId: `e${url.searchParams.get('page')}`, structureId: 's', baseMonthly: 1, currency: 'NGN', effectiveFrom: 'x', bankOnFile: false, history: [] }], page: Number(url.searchParams.get('page')), pageSize: 1, total: 2 }));
    expect(await svc.listCompensation('o1')).toMatchObject({ total: 2, complete: true });
    expect(payrollQueries.previews(svc, 'u1', 'o1').queryKey).not.toEqual(payrollQueries.previews(svc, 'u1', 'o2').queryKey);
  });
});
