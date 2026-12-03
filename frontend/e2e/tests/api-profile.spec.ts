/**
 * Step 3B.2 simulated journey on the API-mode production build (backend
 * mocked in the browser): edit the profile, upload/download/remove a CV,
 * and see completion on the dashboard. No network access or live writes.
 */
import { expect, test, type Route } from '@playwright/test';

const body = (data: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(status < 400 ? { success: true, data, message: 'OK' } : data) });

test('candidate edits the profile and manages the CV', async ({ page, context }) => {
  const profile: Record<string, unknown> = {
    id: 'u1', displayName: 'Ada Lovelace', headline: 'Data analyst', location: 'Lagos', gender: null, yearsExperience: 3, orientation: 'employee', personality: null,
    avatar: { body: 0, skin: 1, hair: 2, hairColor: 0, outfit: 1, outfitColor: 2, accessory: 0 }, photoDataUrl: null, summary: '', skills: [{ name: 'SQL', level: 70 }],
    certifications: [], experience: [], education: [], preferences: { desiredRoles: ['Analyst'], locations: [], minSalary: 0, workModes: ['remote'], employmentTypes: ['full-time'] },
    cvFile: null, visibility: 'employers', homeDistrict: 'tech', interests: [],
  };
  const writes: { key: string; body: string | null }[] = [];
  await context.addCookies([{ name: 'grooveli_session', value: 'mock-session', url: 'http://localhost:3100', httpOnly: true, sameSite: 'Lax' }]);
  await context.route('https://files.example.test/**', (route) => route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4' }));
  await page.route('**/api/v1/**', async (route: Route) => {
    const req = route.request();
    const key = `${req.method()} ${new URL(req.url()).pathname.replace('/api/v1', '')}`;
    if (req.method() !== 'GET') writes.push({ key, body: key === 'POST /me/cv' ? null : req.postData() });
    switch (key) {
      case 'GET /health':
        return route.fulfill(body({ status: 'ok' }));
      case 'GET /auth/session':
        return route.fulfill(body({ user: { id: 'u1', displayName: 'Ada Lovelace', email: 'ada@example.test', emailVerified: true }, memberships: [], activeOrganizationId: null, onboardingComplete: true }));
      case 'GET /me/profile':
        return route.fulfill(body(profile));
      case 'PATCH /me/profile':
        Object.assign(profile, req.postDataJSON());
        return route.fulfill(body({ xp: null }));
      case 'POST /me/cv':
        expect(req.headers()['content-type']).toMatch(/^multipart\/form-data; boundary=/);
        profile.cvFile = { name: 'ada-cv.pdf', sizeKb: 1, addedAt: new Date().toISOString() };
        return route.fulfill(body({ xp: { award: 30, reason: 'cv-upload' } }));
      case 'GET /me/cv':
        return route.fulfill(body(profile.cvFile ? { ...(profile.cvFile as object), downloadUrl: 'https://files.example.test/cv?sig=abc' } : null));
      case 'DELETE /me/cv':
        profile.cvFile = null;
        return route.fulfill(body(null));
      case 'GET /me/progress':
        return route.fulfill(body({ progress: { xp: 120, level: 2, xpIntoLevel: 20, xpForNextLevel: 200, reputation: 3 }, events: [] }));
      case 'GET /me/applications':
        return route.fulfill(body({ items: [], page: 1, pageSize: 5, total: 0 }));
      case 'GET /me/interviews':
        return route.fulfill(body([]));
    }
    return route.fulfill(body({ success: false, message: 'Not found', error: { code: 'NOT_FOUND' } }, 404));
  });

  // Profile: change the headline only
  await page.goto('/app/profile');
  const headline = page.getByLabel('Headline');
  await expect(headline).toHaveValue('Data analyst', { timeout: 30_000 });
  await headline.fill('Senior data analyst');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  expect(writes).toEqual([{ key: 'PATCH /me/profile', body: JSON.stringify({ headline: 'Senior data analyst' }) }]);

  // CV: reject a PNG, upload a PDF, download, remove
  await page.goto('/app/cv');
  const input = page.getByLabel('Attach CV');
  await input.setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('png') });
  await expect(page.getByText('Upload a PDF or Word (.docx) file.')).toBeVisible();
  await input.setInputFiles({ name: 'ada-cv.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') });
  await expect(page.getByText(/ada-cv\.pdf/)).toBeVisible();
  const popup = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Download' }).click();
  await expect.poll(async () => (await popup).url()).toContain('files.example.test/cv');
  await (await popup).close();
  await page.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText(/ada-cv\.pdf/)).toHaveCount(0);
  expect(writes.map((w) => w.key)).toEqual(['PATCH /me/profile', 'POST /me/cv', 'DELETE /me/cv']);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))).not.toContain('sig=abc');

  // Dashboard completion from the live profile
  await page.goto('/app');
  await expect(page.getByText(/% complete/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('link', { name: 'Upload CV' })).toBeVisible();
});
