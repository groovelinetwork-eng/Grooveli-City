/**
 * Step 4A simulated career journey on the API-mode production build (backend
 * mocked in the browser): claim a mission, take a skill challenge, complete a
 * course module, then see the dashboard and achievements. No live writes.
 */
import { expect, test, type Route } from '@playwright/test';
import { expectDialogCentred } from './support/dialog-centring';

const body = (data: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(status < 400 ? { success: true, data, message: 'OK' } : data) });

test('candidate progresses through missions, a challenge and a course', async ({ page, context }) => {
  const s = { xp: 120, claimed: false, modules: [] as number[], challengeDone: false };
  const writes: string[] = [];
  await context.addCookies([{ name: 'grooveli_session', value: 'mock-session', url: 'http://localhost:3100', httpOnly: true, sameSite: 'Lax' }]);
  await page.route('**/api/v1/**', async (route: Route) => {
    const req = route.request();
    const key = `${req.method()} ${new URL(req.url()).pathname.replace('/api/v1', '')}`;
    if (req.method() !== 'GET') writes.push(key);
    const events = s.challengeDone ? [{ id: 'e1', reason: 'skill-challenge', amount: 40, at: new Date().toISOString(), ref: 'c1' }] : [];
    switch (key) {
      case 'GET /health':
        return route.fulfill(body({ status: 'ok' }));
      case 'GET /auth/session':
        return route.fulfill(body({ user: { id: 'u1', displayName: 'Ada Lovelace', email: 'ada@example.test', emailVerified: true }, memberships: [], activeOrganizationId: null, onboardingComplete: true }));
      case 'GET /me/progress':
        return route.fulfill(body({ progress: { xp: s.xp, level: s.xp >= 250 ? 3 : 2, xpIntoLevel: 20, xpForNextLevel: 200, reputation: 2 }, events }));
      case 'GET /career/missions':
        return route.fulfill(body([{ id: 'm1', title: 'Get job-ready', description: 'Profile and CV', kind: 'career', rewardXp: 150, district: 'tech', orientations: 'all', claimed: s.claimed, done: { o1: true, o2: true }, objectives: [{ id: 'o1', label: 'Complete your profile', check: 'profile-complete' }, { id: 'o2', label: 'Upload a CV', check: 'cv-uploaded' }] }]));
      case 'POST /me/missions/m1/claim':
        s.claimed = true;
        s.xp += 150;
        return route.fulfill(body({ xp: { award: 150, reason: 'mission-complete' } }));
      case 'GET /career/challenges':
        return route.fulfill(body([{ id: 'c1', title: 'SQL basics', skill: 'SQL', district: 'tech', xp: 40, questions: [{ id: 'q1', prompt: 'Which clause filters rows?', options: ['ORDER BY', 'WHERE'] }] }]));
      case 'POST /career/challenges/c1/attempts':
        s.challengeDone = true;
        s.xp += 40;
        return route.fulfill(body({ score: 1, total: 1, xp: { award: 40, reason: 'skill-challenge' }, review: [{ questionId: 'q1', correct: true, answer: 1, explanation: 'WHERE filters rows.' }] }));
      case 'GET /career/courses':
        return route.fulfill(body([{ id: 'k1', title: 'SQL for analysts', provider: 'Grooveli Academy', skill: 'SQL', hours: 4, xp: 60, modules: ['Selecting data', 'Joins'], completedModules: s.modules }]));
      case 'PUT /me/courses/k1/modules/0':
        s.modules = [0];
        return route.fulfill(body({ completed: false, xp: null }));
      case 'GET /me/job-matches':
        return route.fulfill(body({ items: [], page: 1, pageSize: 12, total: 0 }));
      case 'GET /me/achievements':
        return route.fulfill(body([{ id: 'a1', title: 'Mission accomplished', description: 'Claim a mission', icon: '🎯', rule: { type: 'missions', min: 1 }, unlocked: s.claimed, unlockedAt: null }]));
      case 'GET /me/profile':
      case 'GET /career/assessment':
        return route.fulfill(body({ success: false, message: 'Not found', error: { code: 'NOT_FOUND' } }, 404));
      case 'GET /me/applications':
        return route.fulfill(body({ items: [], page: 1, pageSize: 5, total: 0 }));
      case 'GET /me/interviews':
        return route.fulfill(body([]));
    }
    return route.fulfill(body({ success: false, message: 'Not found', error: { code: 'NOT_FOUND' } }, 404));
  });

  // Mission claim (double click sends one request; XP comes from the refetch)
  await page.goto('/app/missions');
  await expect(page.getByText('Level 2 · 120 XP')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Claim reward' }).dblclick();
  await expect(page.getByText('Claimed', { exact: true })).toBeVisible();
  await expect(page.getByText('Level 3 · 270 XP')).toBeVisible();

  // Skill challenge scored by the server
  await page.getByRole('tab', { name: 'Skill challenges' }).click();
  await page.getByRole('button', { name: 'Start' }).click();
  const dialog = page.getByRole('dialog');
  await expectDialogCentred(page, dialog, `dialog-career-challenge-${test.info().project.name}`); // G04 global dialog centring
  await dialog.getByLabel('WHERE').check();
  await dialog.getByRole('button', { name: 'Submit answers' }).click();
  await expect(dialog.getByText('Score: 1/1')).toBeVisible();
  await expect(dialog.getByText('WHERE filters rows.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).first().click();
  await expect(page.getByText('XP earned')).toBeVisible();

  // Course module
  await page.goto('/app/learning');
  await page.getByLabel('Selecting data').click(); // ticks only after the server confirms
  await expect(page.getByLabel('Selecting data')).toBeChecked();

  // Dashboard and achievements reflect the server
  await page.goto('/app');
  await expect(page.getByText('1 of 1 missions claimed')).toBeVisible({ timeout: 30_000 });
  await page.goto('/app/achievements');
  await expect(page.getByText('Achievements (1/1)')).toBeVisible({ timeout: 30_000 });

  expect(writes).toEqual(['POST /me/missions/m1/claim', 'POST /career/challenges/c1/attempts', 'PUT /me/courses/k1/modules/0']);
});
