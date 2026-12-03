/** Step 4A career development in API mode against a fake backend. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: { ...actual.config, dataMode: 'api' } };
});
vi.mock('next/navigation', () => ({
  usePathname: () => '/app/missions',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const { QueryProvider } = await import('@/components/query-provider');
const { AuthProvider } = await import('@/lib/auth/api-auth');
const { ApiMissionsPage, ApiLearningPage, ApiAchievementsPage } = await import('@/components/career/api-career-views');

type Handler = (init: RequestInit) => Response | Promise<Response>;
let routes: Record<string, Handler> = {};
const calls: string[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown) => json({ success: true, data, message: 'OK' });
const fail = (status: number, code: string) => json({ success: false, message: 'x', error: { code } }, status);
let missions: Record<string, unknown>[];
let xp = 100;
const mission = (id: string, done: Record<string, boolean>, claimed = false) => ({
  id, title: `Mission ${id}`, description: 'd', kind: 'career', rewardXp: 150, district: 'tech', orientations: 'all', claimed, done,
  objectives: [{ id: `${id}-a`, label: 'Complete your profile', check: 'profile-complete' }, { id: `${id}-b`, label: 'Upload a CV', check: 'cv-uploaded' }],
});

beforeEach(() => {
  calls.length = 0;
  xp = 100;
  missions = [mission('m1', { 'm1-a': true, 'm1-b': true }), mission('m2', { 'm2-a': true })];
  routes = {
    'GET /health': () => ok({ status: 'ok' }),
    'GET /auth/session': () => ok({ user: { id: 'u1', displayName: 'Ada', email: 'a@example.test', emailVerified: true }, memberships: [], activeOrganizationId: null, onboardingComplete: true }),
    'GET /me/progress': () => ok({ progress: { xp, level: 2, xpIntoLevel: 10, xpForNextLevel: 200, reputation: 1 }, events: [] }),
    'GET /career/missions': () => ok(missions),
    'GET /career/challenges': () => ok([{ id: 'c1', title: 'SQL basics', skill: 'SQL', district: 'tech', xp: 40, questions: [{ id: 'q1', prompt: 'Pick one', options: ['A', 'B'] }] }]),
    'GET /me/achievements': () => ok([]),
    'GET /me/profile': () => json({ success: false, message: 'x', error: { code: 'NOT_FOUND' } }, 404),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://localhost');
      const key = `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`;
      calls.push(key);
      const h = routes[key];
      return h ? h(init) : fail(404, 'NOT_FOUND');
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());
const wrap = (ui: ReactNode) => render(<QueryProvider><AuthProvider>{ui}</AuthProvider></QueryProvider>);
const posts = (prefix: string) => calls.filter((c) => c.startsWith(prefix));

describe('missions (API mode)', () => {
  it('claims only a completed mission, once, and shows the server state and XP afterwards', async () => {
    let release!: () => void;
    routes['POST /me/missions/m1/claim'] = async () => {
      await new Promise<void>((r) => (release = r));
      missions[0] = mission('m1', { 'm1-a': true, 'm1-b': true }, true);
      xp = 250;
      return ok({ xp: { award: 150, reason: 'mission-complete' } });
    };
    wrap(<ApiMissionsPage />);
    const [m1, m2] = await screen.findAllByRole('article');
    expect(within(m2!).getByRole('button', { name: 'Claim reward' })).toBeDisabled(); // objectives not done
    const claim = within(m1!).getByRole('button', { name: 'Claim reward' });
    await userEvent.click(claim);
    await userEvent.click(claim);
    await waitFor(() => expect(posts('POST /me/missions')).toHaveLength(1));
    release();
    expect(await within(m1!).findByText('Claimed')).toBeInTheDocument();
    expect(await screen.findByText('Level 2 · 250 XP')).toBeInTheDocument(); // refetched, not computed locally
    expect(posts('POST /me/missions')).toHaveLength(1);
  });

  it('an already-claimed mission (409) shows a message and the refreshed state', async () => {
    routes['POST /me/missions/m1/claim'] = () => {
      missions[0] = mission('m1', { 'm1-a': true, 'm1-b': true }, true);
      return fail(409, 'CONFLICT');
    };
    wrap(<ApiMissionsPage />);
    const [m1] = await screen.findAllByRole('article');
    await userEvent.click(within(m1!).getByRole('button', { name: 'Claim reward' }));
    expect(await screen.findByText(/already claimed|claimed before/i)).toBeInTheDocument();
    expect(await within(m1!).findByText('Claimed')).toBeInTheDocument();
  });

  it('a challenge is scored by the server and its review is shown', async () => {
    routes['POST /career/challenges/c1/attempts'] = (init) => {
      expect(JSON.parse(String(init.body))).toEqual({ answers: [1] });
      return ok({ score: 1, total: 1, xp: { award: 40, reason: 'skill-challenge' }, review: [{ questionId: 'q1', correct: true, answer: 1, explanation: 'B is right.' }] });
    };
    wrap(<ApiMissionsPage />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Skill challenges' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByLabelText(/B/));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Submit answers' }));
    expect(await within(dialog).findByText('Score: 1/1')).toBeInTheDocument();
    expect(within(dialog).getByText('B is right.')).toBeInTheDocument();
    expect(posts('POST /career/challenges')).toHaveLength(1);
  });
});

describe('learning and achievements (API mode)', () => {
  it('completes a module through PUT and shows the server progress', async () => {
    let done: number[] = [];
    routes['GET /career/courses'] = () => ok([{ id: 'k1', title: 'SQL course', provider: 'Grooveli', skill: 'SQL', hours: 3, xp: 60, modules: ['Intro', 'Joins'], completedModules: done }]);
    routes['GET /me/job-matches'] = () => ok({ items: [], page: 1, pageSize: 12, total: 0 });
    routes['PUT /me/courses/k1/modules/0'] = () => ((done = [0]), ok({ completed: false, xp: null }));
    wrap(<ApiLearningPage />);
    await userEvent.click(await screen.findByLabelText('Intro'));
    await waitFor(() => expect(screen.getByLabelText('Intro')).toBeChecked());
    expect(posts('PUT /me/courses')).toHaveLength(1);
  });

  it('shows backend unlock status only', async () => {
    routes['GET /me/achievements'] = () => ok([{ id: 'a1', title: 'First steps', description: 'd', icon: '🏁', rule: { type: 'xp', min: 1 }, unlocked: true, unlockedAt: '2026-11-29T00:00:00.000Z' }, { id: 'a2', title: 'Pro', description: 'd', icon: '🏆', rule: { type: 'xp', min: 9999 }, unlocked: false }]);
    routes['GET /me/applications'] = () => ok({ items: [], page: 1, pageSize: 1, total: 0 });
    routes['GET /me/interviews'] = () => ok([]);
    wrap(<ApiAchievementsPage />);
    expect(await screen.findByText('Achievements (1/2)')).toBeInTheDocument();
    expect(screen.getAllByText('Locked')).toHaveLength(1);
  });

  it('a failed missions load is an error, not an empty list', async () => {
    routes['GET /career/missions'] = () => fail(500, 'INTERNAL');
    wrap(<ApiMissionsPage />);
    expect(await screen.findByText(/Something went wrong|Something needs attention|temporarily unavailable/, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByText('No missions for your profile yet')).toBeNull();
  }, 15_000);
});
