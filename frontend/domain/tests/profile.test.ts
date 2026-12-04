import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  createApiClient,
  createCandidateProfileService,
  CV_BACKEND_MAX_BYTES,
  CV_DEFAULT_UPLOAD_MAX_BYTES,
  effectiveCvLimit,
  onboardingInput,
  profileCompletion,
  profilePatch,
  validateCvFile,
  type ApiCandidateProfile,
} from '../src/api';
import { createApiProxy, redactEnvelope } from '../src/api/proxy';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown) => json({ success: true, data, message: 'OK' });
const profile: ApiCandidateProfile = {
  id: 'u1', displayName: 'Ada', headline: 'Data analyst', location: 'Lagos', gender: null, yearsExperience: 3, orientation: 'employee', personality: null,
  avatar: { body: 0, skin: 1, hair: 2, hairColor: 0, outfit: 1, outfitColor: 2, accessory: 0 }, photoDataUrl: null, summary: '', skills: [{ name: 'SQL', level: 70 }],
  certifications: [], experience: [], education: [], preferences: { desiredRoles: ['Analyst'], locations: [], minSalary: 0, workModes: ['remote'], employmentTypes: ['full-time'] },
  cvFile: null, visibility: 'employers', homeDistrict: 'tech', interests: ['data'],
};

function backend(handler: (key: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { key: string; init: RequestInit }[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const key = `${init.method ?? 'GET'} ${new URL(String(input), 'http://x').pathname.replace('/api/v1', '')}`;
    calls.push({ key, init });
    return key === 'GET /health' ? ok({ status: 'ok' }) : handler(key, init);
  }) as unknown as typeof globalThis.fetch;
  return { svc: createCandidateProfileService(createApiClient({ baseUrl: '/api/v1', fetch })), calls: () => calls.filter((c) => c.key !== 'GET /health') };
}

describe('profile updates', () => {
  it('patches only changed, documented fields (never id or cvFile)', () => {
    const draft = { ...profile, headline: 'Senior analyst', cvFile: { name: 'x.pdf', sizeKb: 1, addedAt: 'now' }, id: 'other' };
    expect(profilePatch(profile, draft)).toEqual({ headline: 'Senior analyst' });
    expect(profilePatch(profile, { skills: [{ name: 'SQL', level: 70 }] })).toEqual({}); // unchanged arrays are not sent
    expect(profilePatch(profile, { interests: ['data', 'ai'], homeDistrict: 'finance' })).toEqual({ interests: ['data', 'ai'], homeDistrict: 'finance' });
  });

  it('sends one PATCH with the minimal body; an empty patch sends nothing; failures are not retried', async () => {
    const { svc, calls } = backend((key, init) => (JSON.parse(String(init.body)).headline === 'fail' ? json({ success: false, message: 'x', error: { code: 'INTERNAL' } }, 500) : ok({ xp: { award: 50, reason: 'profile-complete' } })));
    expect(await svc.updateProfile({ headline: 'New' })).toEqual({ xpAward: 50 });
    expect(JSON.parse(String(calls()[0]!.init.body))).toEqual({ headline: 'New' });
    expect(await svc.updateProfile({})).toEqual({ xpAward: 0 });
    await expect(svc.updateProfile({ headline: 'fail' })).rejects.toMatchObject({ category: 'server' });
    expect(calls().filter((c) => c.key === 'PATCH /me/profile')).toHaveLength(2);
  });

  it('onboarding sends the full documented input once and surfaces 409 when already complete', async () => {
    const input = onboardingInput(profile);
    expect(input).not.toHaveProperty('id');
    expect(input).not.toHaveProperty('cvFile');
    expect(input).toMatchObject({ homeDistrict: 'tech', interests: ['data'], visibility: 'employers' });
    const { svc, calls } = backend(() => json({ success: false, message: 'Onboarding is already complete', error: { code: 'CONFLICT' } }, 409));
    await expect(svc.completeOnboarding(input)).rejects.toMatchObject({ category: 'conflict' });
    expect(calls().filter((c) => c.key === 'POST /me/onboarding')).toHaveLength(1);
  });

  it('adapts the profile and rejects a malformed one', async () => {
    expect(await backend(() => ok(profile)).svc.getProfile()).toEqual(profile);
    await expect(backend(() => ok({ id: 'u1' })).svc.getProfile()).rejects.toBeInstanceOf(ApiError);
  });

  it('computes completion with the missing items', () => {
    const c = profileCompletion(profile);
    expect(c.percent).toBe(30);
    expect(c.missing).toContain('CV');
  });
});

describe('CV files', () => {
  const file = (name: string, size: number, type: string) => ({ name, size, type });
  it('uses a configurable effective limit, capped at the backend 5 MB', () => {
    expect(effectiveCvLimit(undefined)).toBe(CV_DEFAULT_UPLOAD_MAX_BYTES);
    expect(effectiveCvLimit(10 * 1024 * 1024)).toBe(CV_BACKEND_MAX_BYTES);
    expect(effectiveCvLimit(1_000_000)).toBe(1_000_000);
    expect(CV_DEFAULT_UPLOAD_MAX_BYTES).toBeLessThan(4.5 * 1000 * 1000); // below the hosting body limit with multipart overhead
  });

  it('accepts PDF and DOCX only, within the limit', () => {
    const max = 4 * 1024 * 1024;
    expect(validateCvFile(file('cv.pdf', 1000, 'application/pdf'), max)).toBeNull();
    expect(validateCvFile(file('cv.docx', 1000, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'), max)).toBeNull();
    expect(validateCvFile(file('cv.doc', 1000, 'application/msword'), max)).toMatch(/PDF or Word/);
    expect(validateCvFile(file('cv.pdf.exe', 1000, 'application/pdf'), max)).toMatch(/PDF or Word/);
    expect(validateCvFile(file('cv.png', 1000, 'image/png'), max)).toMatch(/PDF or Word/);
    expect(validateCvFile(file('cv.pdf', max + 1, 'application/pdf'), max)).toBe('Files must be 4 MB or smaller.');
    expect(validateCvFile(file('cv.pdf', 0, 'application/pdf'), max)).toBe('This file is empty.');
  });

  it('uploads as multipart once, deletes, and fetches the download URL on demand', async () => {
    const { svc, calls } = backend((key) =>
      key === 'POST /me/cv' ? ok({ xp: { award: 30, reason: 'cv-upload' } }) : key === 'GET /me/cv' ? ok({ name: 'cv.pdf', sizeKb: 1, addedAt: 'x', downloadUrl: 'https://files.example.test/s?sig=1' }) : ok(null),
    );
    const f = new File([new Uint8Array([37, 80, 68, 70])], 'cv.pdf', { type: 'application/pdf' });
    expect(await svc.uploadCv(f)).toEqual({ xpAward: 30 });
    const body = calls()[0]!.init.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect((body.get('file') as File).name).toBe('cv.pdf');
    await svc.deleteCv();
    expect(await svc.getCvDownloadUrl()).toBe('https://files.example.test/s?sig=1');
    expect(calls().map((c) => c.key)).toEqual(['POST /me/cv', 'DELETE /me/cv', 'GET /me/cv']);
  });

  it('a rejected upload (415/413) is reported, not retried', async () => {
    const { svc, calls } = backend(() => json({ success: false, message: 'Upload a PDF', error: { code: 'UNSUPPORTED_MEDIA_TYPE' } }, 415));
    await expect(svc.uploadCv(new File(['x'], 'cv.pdf', { type: 'application/pdf' }))).rejects.toMatchObject({ category: 'unsupported-media' });
    expect(calls()).toHaveLength(1);
  });
});

describe('restricted interview fields at the proxy boundary', () => {
  it('strips interviewer notes and scorecards from GET /me/interviews', async () => {
    const upstream = vi.fn(async () =>
      json({ success: true, message: 'OK', data: [{ id: 'i1', jobId: 'j', status: 'scheduled', notes: 'internal', scorecard: [{ criterion: 'x', score: 2 }] }] }),
    ) as unknown as typeof fetch;
    const proxy = createApiProxy({ target: 'https://api.example.test', fetch: upstream });
    const res = await proxy(new Request('http://localhost:3000/api/v1/me/interviews', { headers: { cookie: 'grooveli_session=s' } }));
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).not.toContain('internal');
    expect(text).not.toContain('scorecard');
    expect(JSON.parse(text).data[0]).toEqual({ id: 'i1', jobId: 'j', status: 'scheduled' });
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('never passes an unparseable body through', () => {
    expect(redactEnvelope('not json', (d) => d)).not.toContain('not json');
  });
});
