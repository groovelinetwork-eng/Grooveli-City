/**
 * LIVE, read-only Step 3B.1 check (opt-in): one candidate login, then the
 * candidate pages read applications, interviews, progress, matches and saved
 * jobs, plus CV metadata. Every non-GET request other than sign-in/sign-out is
 * aborted in the browser, so no business write can leave it. Only counts and
 * shapes are printed (no names, emails or ids).
 *
 *   pnpm --filter @grooveli/frontend-e2e test:api:live -g "candidate reads"
 */
import { expect, test } from '@playwright/test';

const env = (k: string) => process.env[k] ?? '';
const CANDIDATE = { email: env('E2E_CANDIDATE_EMAIL'), password: env('E2E_CANDIDATE_PASSWORD') };
test.skip(process.env.E2E_LIVE !== '1' || !CANDIDATE.email, 'live credentials not provided');
test.setTimeout(240_000);

test('candidate reads: applications, interviews, CV metadata, progress, matches, saved jobs', async ({ page }) => {
  const blocked: string[] = [];
  const reads: string[] = [];
  await page.route('**/api/v1/**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1', '');
    if (req.method() === 'GET') {
      reads.push(path);
      return route.continue();
    }
    if (req.method() === 'POST' && (path === '/auth/login' || path === '/auth/logout')) return route.continue();
    blocked.push(`${req.method()} ${path}`);
    return route.abort();
  });
  const T = { timeout: 120_000 };

  await page.goto('/login?next=%2Fapp');
  await page.getByLabel('Email').fill(CANDIDATE.email);
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill(CANDIDATE.password);
  await page.getByTestId('login-submit').click(); // the only login in this run; never retried
  await expect(page).toHaveURL(/\/app$/, T);

  // Raw shapes through the same-origin proxy (the browser's own session cookie).
  const get = async (p: string) => {
    const r = await page.request.get(`/api/v1${p}`);
    return { status: r.status(), data: r.ok() ? ((await r.json()) as { data: unknown }).data : null };
  };
  const apps = await get('/me/applications?page=1&pageSize=50');
  const interviews = await get('/me/interviews');
  const cv = await get('/me/cv');
  const progress = await get('/me/progress');
  const matches = await get('/me/job-matches?page=1&pageSize=12');
  const saved = await get('/me/saved-jobs');
  const appItems = (apps.data as { items?: { status: string }[]; total?: number } | null)?.items ?? [];
  const statusCounts = appItems.reduce<Record<string, number>>((m, a) => ((m[a.status] = (m[a.status] ?? 0) + 1), m), {});

  // The pages render the same data without errors.
  await expect(page.getByText(/\d+ in total|No applications yet/).first()).toBeVisible(T);
  await page.goto('/app/applications');
  await expect(page.getByRole('article').first().or(page.getByText('No applications yet'))).toBeVisible(T);
  const cards = await page.getByRole('article').count();
  await page.goto('/app/interviews');
  await expect(page.getByRole('article').first().or(page.getByText('No interviews yet'))).toBeVisible(T);
  const interviewCards = await page.getByRole('article').count();
  const notesShown = await page.getByText(/scorecard/i).count();

  console.log(
    JSON.stringify({
      applications: { status: apps.status, total: (apps.data as { total?: number } | null)?.total, statusCounts, cardsRendered: cards },
      interviews: { status: interviews.status, count: Array.isArray(interviews.data) ? interviews.data.length : null, cardsRendered: interviewCards, internalFieldsShown: notesShown },
      cv: { status: cv.status, present: cv.data != null },
      progress: { status: progress.status, hasLevel: typeof (progress.data as { progress?: { level?: unknown } } | null)?.progress?.level === 'number' },
      matches: { status: matches.status, total: (matches.data as { total?: number } | null)?.total ?? null },
      saved: { status: saved.status, count: Array.isArray(saved.data) ? saved.data.length : null },
      reads: reads.length,
      blockedWrites: blocked,
    }),
  );
  expect(blocked).toEqual([]);
  expect(apps.status).toBe(200);
  expect(interviews.status).toBe(200);
  expect(cards).toBe(appItems.length > 20 ? 20 : appItems.length);
});
