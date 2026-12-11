/**
 * Step 3B.1 simulated journey on the API-mode production build, with the
 * backend mocked in the browser: discovery → job detail → apply → tracking →
 * dashboard. No network access, credentials or live writes.
 */
import { expect, test, type Route } from '@playwright/test';
import { expectDialogCentred } from './support/dialog-centring';
import { JOBS } from '../../domain/src/fixtures/jobs';
import { ORGANIZATIONS } from '../../domain/src/fixtures/orgs';

const body = (data: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(status < 400 ? { success: true, data, message: 'OK' } : data) });
const notFound = body({ success: false, message: 'Not found', error: { code: 'NOT_FOUND' } }, 404);
const job = { ...JOBS.find((j) => j.status === 'published')!, closesOn: '2099-12-31' };
const org = ORGANIZATIONS.find((o) => o.id === job.organizationId)!;
const match = { score: 78, band: 'good', constraints: [{ key: 'location', label: 'Location', passed: true, detail: 'ok' }], matchedSkills: [], missingSkills: [], reasons: ['Skills overlap'], gaps: [] };
const page1 = <T,>(items: T[]) => ({ items, page: 1, pageSize: 50, total: items.length });

test('candidate discovers a job, applies once, and tracks it', async ({ page, context }) => {
  const applications: Record<string, unknown>[] = [];
  const writes: string[] = [];
  await context.addCookies([{ name: 'grooveli_session', value: 'mock-session', url: 'http://localhost:3100', httpOnly: true, sameSite: 'Lax' }]);
  await page.route('**/api/v1/**', async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1', '');
    const key = `${req.method()} ${path}`;
    if (req.method() !== 'GET') writes.push(key);
    switch (key) {
      case 'GET /health':
        return route.fulfill(body({ status: 'ok' }));
      case 'GET /auth/session':
        return route.fulfill(body({ user: { id: 'u1', displayName: 'Ada Lovelace', email: 'ada@example.test', emailVerified: true }, memberships: [], activeOrganizationId: null, onboardingComplete: true }));
      case 'GET /me/job-matches':
        return route.fulfill(body({ items: [{ job, match }], page: 1, pageSize: 12, total: 1 }));
      case `GET /me/job-matches/${job.id}`:
        return route.fulfill(body(match));
      case 'GET /me/saved-jobs':
        return route.fulfill(body([]));
      case `GET /jobs/${job.id}`:
        return route.fulfill(body(job));
      case 'GET /me/cv':
        return route.fulfill(body({ name: 'ada-cv.pdf', sizeKb: 84, addedAt: '2026-11-01T09:00:00.000Z', downloadUrl: 'https://files.example.test/signed' }));
      case 'GET /me/applications':
        return route.fulfill(body(page1(applications)));
      case 'GET /me/interviews':
        return route.fulfill(body([]));
      case 'GET /me/progress':
        return route.fulfill(body({ progress: { xp: 340, level: 2, xpIntoLevel: 40, xpForNextLevel: 300, reputation: 12 }, events: [] }));
      case `POST /jobs/${job.id}/applications`: {
        const { coverLetter } = req.postDataJSON() as { coverLetter: string };
        const now = new Date().toISOString();
        const app = { id: 'app-1', jobId: job.id, candidateId: 'u1', candidateName: 'Ada Lovelace', status: 'submitted', submittedAt: now, coverLetter, fitScore: 78, history: [{ status: 'submitted', at: now }] };
        applications.push(app);
        return route.fulfill(body({ application: app, xp: { award: 40, reason: 'suitable-application' } }, 201));
      }
    }
    if (key === `GET /orgs/${org.id}`) return route.fulfill(body({ profile: org, vacancies: [] }));
    return route.fulfill(notFound);
  });

  // Discovery
  await page.goto('/app/jobs');
  await expect(page.getByText('78% fit').first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole('article').getByRole('link', { name: job.title }).first().click();
  await expect(page).toHaveURL(new RegExp(`/app/jobs/${job.id}$`));

  // Apply (with a double click on confirm)
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel(/Cover note/)).toHaveValue(new RegExp(job.title));
  await expectDialogCentred(page, dialog, `dialog-applications-apply-${test.info().project.name}`); // G04 global dialog centring
  await dialog.getByRole('button', { name: 'Review' }).click();
  await expect(dialog.getByText(/CV on file: ada-cv\.pdf/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Confirm & submit' }).dblclick();
  await expect(dialog.getByText(/Your application was submitted/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Applied · submitted' })).toBeVisible();
  expect(writes).toEqual([`POST /jobs/${job.id}/applications`]);

  // Tracking
  await dialog.getByRole('link', { name: 'View applications' }).click();
  await expect(page).toHaveURL(/\/app\/applications$/);
  const card = page.getByRole('article');
  await expect(card.getByRole('link', { name: job.title })).toBeVisible();
  await expect(card.getByText(/fit 78%/)).toBeVisible();
  await expect(card.getByRole('button', { name: 'Withdraw' })).toBeVisible();
  await expect(page.getByText(/Simulated|demo employer/i)).toHaveCount(0);

  // Dashboard uses the same real data
  await page.goto('/app');
  await expect(page.getByText('1 in total')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/Level/).first()).toBeVisible();
  await expect(page.getByText('No upcoming interviews')).toBeVisible();
  expect(writes).toHaveLength(1);
});
