/**
 * Step 4B simulated journey on the API-mode production build (backend mocked
 * in the browser): ask the assistant, see the unread count in the header,
 * open a notification (marked read) and land on the application page.
 * No live writes and no AI requests.
 */
import { expect, test, type Route } from '@playwright/test';

const body = (data: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(status < 400 ? { success: true, data, message: 'OK' } : data) });

test('candidate asks the assistant and follows a notification', async ({ page, context }) => {
  const thread: Record<string, unknown>[] = [];
  const unread = new Set(['n1']);
  const writes: string[] = [];
  await context.addCookies([{ name: 'grooveli_session', value: 'mock-session', url: 'http://localhost:3100', httpOnly: true, sameSite: 'Lax' }]);
  await page.route('**/api/v1/**', async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const key = `${req.method()} ${url.pathname.replace('/api/v1', '')}`;
    if (req.method() !== 'GET') writes.push(key);
    switch (key) {
      case 'GET /health':
        return route.fulfill(body({ status: 'ok' }));
      case 'GET /auth/session':
        return route.fulfill(body({ user: { id: 'u1', displayName: 'Ada Lovelace', email: 'ada@example.test', emailVerified: true }, memberships: [], activeOrganizationId: null, onboardingComplete: true }));
      case 'GET /me/assistant/thread':
        return route.fulfill(body(thread));
      case 'POST /me/assistant/messages': {
        const { text } = req.postDataJSON() as { text: string };
        thread.push({ id: 'u-1', role: 'user', text, at: new Date().toISOString() });
        const reply = { id: 'a-1', role: 'assistant', text: 'Focus on SQL and dbt — both appear in your best-fit roles.', at: new Date().toISOString() };
        thread.push(reply);
        return route.fulfill(body(reply));
      }
      case 'GET /me/notifications':
        if (url.searchParams.get('unread') === 'true') return route.fulfill(body({ items: [], page: 1, pageSize: 1, total: unread.size }));
        return route.fulfill(body({ items: [{ id: 'n1', at: new Date().toISOString(), title: 'Application update', body: 'You were shortlisted', href: '/app/applications', read: !unread.has('n1'), kind: 'application' }], page: 1, pageSize: 20, total: 1 }));
      case 'POST /me/notifications/read':
        unread.clear();
        return route.fulfill(body(null));
      case 'GET /me/applications':
        return route.fulfill(body({ items: [], page: 1, pageSize: 20, total: 0 }));
    }
    return route.fulfill(body({ success: false, message: 'Not found', error: { code: 'NOT_FOUND' } }, 404));
  });

  await page.goto('/app/career-center');
  await expect(page.getByRole('link', { name: 'Notifications, 1 unread' })).toBeVisible({ timeout: 30_000 });
  await page.getByLabel('Message the assistant').fill('What should I learn next?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Focus on SQL and dbt — both appear in your best-fit roles.')).toBeVisible();
  await expect(page.getByText('What should I learn next?')).toBeVisible();

  await page.getByRole('link', { name: 'Notifications, 1 unread' }).click();
  await expect(page).toHaveURL(/\/app\/notifications$/);
  await page.getByRole('article').getByRole('link', { name: 'Open' }).click();
  await expect(page).toHaveURL(/\/app\/applications$/);
  await expect(page.getByRole('link', { name: 'Notifications, 0 unread' })).toBeVisible();
  expect(writes).toEqual(['POST /me/assistant/messages', 'POST /me/notifications/read']);
});
