import { describe, expect, it, vi } from 'vitest';
import {
  createApiClient,
  createHrService,
  effectiveHrDocLimit,
  employeeLifecycleActions,
  employeePatch,
  HR_DOC_BACKEND_MAX_BYTES,
  HR_DOC_DEFAULT_UPLOAD_MAX_BYTES,
  hrQueries,
  nextReviewStage,
  validateEmployeeCreate,
  validateHrDocument,
  validateLeaveRequest,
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
  return { svc: createHrService(createApiClient({ baseUrl: '/api/v1', fetch })), calls };
}
const employee = (over: Record<string, unknown> = {}) => ({
  id: 'e1', organizationId: 'o1', name: 'Grace', title: 'Analyst', departmentId: 'd1', locationId: 'l1', managerId: null, email: 'g@x.test', startDate: '2025-01-06',
  employmentType: 'full-time', status: 'active', avatar: { body: 0, skin: 0, hair: 0, hairColor: 0, outfit: 0, outfitColor: 0, accessory: 0 }, publicDirectory: false, documents: [], lifecycleTasks: [], emergencyContact: '', ...over,
});
const create = { name: 'Grace', title: 'Analyst', departmentId: 'd1', locationId: 'l1', email: 'g@x.test', startDate: '2026-12-01', employmentType: 'full-time' as const, baseMonthly: 400000 };

describe('HR rules and mapping', () => {
  it('validates employee creation and leave requests', () => {
    expect(validateEmployeeCreate(create)).toBeNull();
    expect(validateEmployeeCreate({ ...create, email: 'nope' })).toMatch(/email/);
    expect(validateEmployeeCreate({ ...create, departmentId: '' })).toMatch(/department/);
    expect(validateLeaveRequest({ start: '2026-12-10', end: '2026-12-09', reason: '' })).toMatch(/end date/);
    expect(validateLeaveRequest({ start: '2026-12-10', end: '2026-12-10', reason: '' })).toBeNull();
  });

  it('patches only documented, changed profile fields (never status, documents or pay)', () => {
    const saved = employee() as never;
    expect(employeePatch(saved, { ...(saved as object), title: 'Senior analyst', status: 'exited', documents: [{ id: 'x' }], baseMonthly: 1 } as never)).toEqual({ title: 'Senior analyst' });
    expect(employeePatch(saved, { managerId: 'e2' })).toEqual({ managerId: 'e2' });
  });

  it('offers only the lifecycle actions and review stages the backend defines', () => {
    expect(employeeLifecycleActions('active')).toEqual(['start-offboarding']);
    expect(employeeLifecycleActions('offboarding')).toEqual(['complete-offboarding']);
    expect(employeeLifecycleActions('exited')).toEqual([]);
    expect(nextReviewStage('manager-review')).toBe('calibrated');
    expect(nextReviewStage('shared')).toBeNull();
  });

  it('documents: configurable effective limit under the hosting limit, capped at the backend 10 MB; type checks', () => {
    expect(effectiveHrDocLimit(undefined)).toBe(HR_DOC_DEFAULT_UPLOAD_MAX_BYTES);
    expect(HR_DOC_DEFAULT_UPLOAD_MAX_BYTES).toBeLessThan(4.5 * 1000 * 1000);
    expect(effectiveHrDocLimit(50 * 1024 * 1024)).toBe(HR_DOC_BACKEND_MAX_BYTES);
    const max = 4 * 1024 * 1024;
    expect(validateHrDocument({ name: 'contract.pdf', size: 10, type: 'application/pdf' }, max)).toBeNull();
    expect(validateHrDocument({ name: 'id.jpeg', size: 10, type: 'image/jpeg' }, max)).toBeNull();
    expect(validateHrDocument({ name: 'x.exe', size: 10, type: 'application/octet-stream' }, max)).toMatch(/PDF/);
    expect(validateHrDocument({ name: 'big.pdf', size: max + 1, type: 'application/pdf' }, max)).toMatch(/4 MB/);
  });
});

describe('HR service', () => {
  it('creates an employee once with an idempotency key and normalised email; a conflict is not retried', async () => {
    const { svc, calls } = backend((key) => (key.startsWith('POST') ? ok({ employeeId: 'e9' }, 201) : ok(null)));
    expect(await svc.createEmployee('o1', { ...create, email: ' G@X.test ' }, { idempotencyKey: 'k1' })).toEqual({ employeeId: 'e9' });
    expect(new Headers(calls[0]!.init.headers).get('Idempotency-Key')).toBe('k1');
    expect(JSON.parse(String(calls[0]!.init.body)).email).toBe('g@x.test');
    const dup = backend(() => json({ success: false, message: 'Email already used in this organisation', error: { code: 'CONFLICT' } }, 409));
    await expect(dup.svc.createEmployee('o1', create, { idempotencyKey: 'k2' })).rejects.toMatchObject({ category: 'conflict', message: 'Email already used in this organisation' });
    expect(dup.calls).toHaveLength(1);
  });

  it('self-service resolves by organisation through /me/employee; clock-in sends the resolved employee id', async () => {
    const { svc, calls } = backend((key) =>
      key === 'GET /me/employee'
        ? ok({ record: employee(), leaveBalance: { annual: 12 }, leave: [], policiesToAcknowledge: [{ id: 'p1', title: 'Conduct', category: 'conduct', body: '<b>x</b>', updatedAt: '2026-01-01', acknowledgements: 2 }], payslips: [] })
        : ok({ employeeId: 'e1', date: '2026-12-01', status: 'present', hours: 0 }),
    );
    const me = await svc.myEmployment('o1');
    expect(calls[0]!.url.searchParams.get('orgId')).toBe('o1');
    expect(me).toMatchObject({ record: { id: 'e1' }, leaveBalance: { annual: 12 } });
    expect(me.payslips).toEqual([]); // references only; details come from the authorised payslip endpoint (Step 8)
    await svc.clockIn('o1', me.record.id, 'present');
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ employeeId: 'e1', status: 'present' });
  });

  it('reads all leave pages and flags partial lists; decisions are single POSTs', async () => {
    const { svc, calls } = backend((key, _i, url) =>
      key.startsWith('GET') ? ok({ items: [{ id: `l${url.searchParams.get('page')}`, employeeId: 'e1', type: 'annual', start: 'x', end: 'x', days: 1, reason: '', status: 'pending' }], page: Number(url.searchParams.get('page')), pageSize: 1, total: 2 }) : ok({ id: 'l1', status: 'approved' }),
    );
    expect(await svc.listLeave('o1')).toMatchObject({ total: 2, complete: true });
    await svc.decideLeave('o1', 'l1', 'approved');
    expect(calls.filter((c) => c.key.endsWith('/decision'))).toHaveLength(1);
  });

  it('uploads multipart with kind and name; the download link is fetched on demand', async () => {
    const { svc, calls } = backend((key) => (key.startsWith('POST') ? ok({ id: 'd1', name: 'Contract', kind: 'contract', addedOn: 'x', sizeKb: 1 }, 201) : ok({ downloadUrl: 'https://files.example.test/d1?sig=1', expiresAt: 'x' })));
    await svc.uploadDocument('o1', 'e1', new File(['%PDF'], 'c.pdf', { type: 'application/pdf' }), { kind: 'contract', name: 'Contract' });
    const form = calls[0]!.init.body as FormData;
    expect([form.get('kind'), form.get('name'), (form.get('file') as File).name]).toEqual(['contract', 'Contract', 'c.pdf']);
    expect(await svc.documentLink('o1', 'e1', 'd1')).toBe('https://files.example.test/d1?sig=1');
  });

  it('keys HR data by user and organisation', () => {
    const { svc } = backend(() => ok(null));
    expect(hrQueries.employees(svc, 'u1', 'o1').queryKey).not.toEqual(hrQueries.employees(svc, 'u1', 'o2').queryKey);
    expect(hrQueries.me(svc, 'u1', 'o1').queryKey).toEqual(['grooveli', 'api', 'org', 'u1', 'o1', 'hr-me']);
  });
});
