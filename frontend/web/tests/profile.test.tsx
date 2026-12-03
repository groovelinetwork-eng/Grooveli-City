/** Step 3B.2 candidate profile, onboarding, CV and privacy in API mode against a fake backend. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: { ...actual.config, dataMode: 'api', cvUploadMaxBytes: 4 * 1024 * 1024 } };
});
vi.mock('next/navigation', () => ({
  usePathname: () => '/app/profile',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const { QueryProvider } = await import('@/components/query-provider');
const { AuthProvider } = await import('@/lib/auth/api-auth');
const ProfilePage = (await import('@/app/app/profile/page')).default;
const CvPage = (await import('@/app/app/cv/page')).default;
const OnboardingPage = (await import('@/app/onboarding/candidate/page')).default;
const SettingsPage = (await import('@/app/app/settings/page')).default;

type Handler = (init: RequestInit) => Response | Promise<Response>;
let routes: Record<string, Handler> = {};
const calls: { key: string; init: RequestInit }[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown) => json({ success: true, data, message: 'OK' });
let profile: Record<string, unknown>;
let onboarded = true;
const writes = (k?: string) => calls.filter((c) => !c.key.startsWith('GET ') && (!k || c.key === k));

beforeEach(() => {
  calls.length = 0;
  onboarded = true;
  profile = {
    id: 'u1', displayName: 'Ada', headline: 'Data analyst', location: 'Lagos', gender: null, yearsExperience: 3, orientation: 'employee', personality: null,
    avatar: { body: 0, skin: 1, hair: 2, hairColor: 0, outfit: 1, outfitColor: 2, accessory: 0 }, photoDataUrl: null, summary: 'Analyst with five years of SQL.',
    skills: [{ name: 'SQL', level: 70 }], certifications: [], experience: [], education: [],
    preferences: { desiredRoles: ['Analyst'], locations: [], minSalary: 0, workModes: ['remote'], employmentTypes: ['full-time'] },
    cvFile: null, visibility: 'employers', homeDistrict: 'tech', interests: ['data'],
  };
  routes = {
    'GET /health': () => ok({ status: 'ok' }),
    'GET /auth/session': () => ok({ user: { id: 'u1', displayName: 'Ada', email: 'a@example.test', emailVerified: true }, memberships: [], activeOrganizationId: null, onboardingComplete: onboarded }),
    'GET /me/profile': () => ok(profile),
    'GET /me/progress': () => ok({ progress: { xp: 100, level: 2, xpIntoLevel: 10, xpForNextLevel: 200, reputation: 4 }, events: [] }),
    'PATCH /me/profile': (init) => {
      Object.assign(profile, JSON.parse(String(init.body)));
      return ok({ xp: null });
    },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://localhost');
      const key = `${init.method ?? 'GET'} ${url.pathname.replace('/api/v1', '')}`;
      calls.push({ key, init });
      const h = routes[key];
      return h ? h(init) : json({ success: false, message: 'Not found', error: { code: 'NOT_FOUND' } }, 404);
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());
const wrap = (ui: ReactNode) => render(<QueryProvider><AuthProvider>{ui}</AuthProvider></QueryProvider>);

describe('profile editing (API mode)', () => {
  it('loads the live profile, saves only the changed field, and reconciles from GET /me/profile', async () => {
    wrap(<ProfilePage />);
    const headline = await screen.findByLabelText('Headline');
    expect(headline).toHaveValue('Data analyst');
    await userEvent.clear(headline);
    await userEvent.type(headline, 'Senior data analyst');
    const gets = calls.filter((c) => c.key === 'GET /me/profile').length;
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(writes('PATCH /me/profile')).toHaveLength(1));
    expect(JSON.parse(String(writes('PATCH /me/profile')[0]!.init.body))).toEqual({ headline: 'Senior data analyst' });
    await waitFor(() => expect(calls.filter((c) => c.key === 'GET /me/profile').length).toBeGreaterThan(gets));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled());
  });

  it('edits home district and interests (backend-only fields)', async () => {
    wrap(<ProfilePage />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Work preferences' }));
    await userEvent.selectOptions(screen.getByLabelText('Home district'), 'finance');
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(writes('PATCH /me/profile')).toHaveLength(1));
    expect(JSON.parse(String(writes('PATCH /me/profile')[0]!.init.body))).toEqual({ homeDistrict: 'finance' });
  });

  it('a failed profile load is an error state, not an empty form', async () => {
    routes['GET /me/profile'] = () => json({ success: false, message: 'x', error: { code: 'INTERNAL' } }, 500);
    wrap(<ProfilePage />);
    expect(await screen.findByText(/Something went wrong|Something needs attention|temporarily unavailable/, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByLabelText('Headline')).toBeNull();
  }, 15_000);
});

describe('CV (API mode)', () => {
  it('rejects unsupported and oversized files before any request, then uploads a PDF once', async () => {
    routes['POST /me/cv'] = () => {
      profile.cvFile = { name: 'ada.pdf', sizeKb: 1, addedAt: '2026-11-29T10:00:00.000Z' };
      return ok({ xp: { award: 30, reason: 'cv-upload' } });
    };
    wrap(<CvPage />);
    const input = (await screen.findByLabelText('Attach CV')) as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['x'], 'cv.png', { type: 'image/png' })] } });
    expect(await screen.findByText('Upload a PDF or Word (.docx) file.')).toBeInTheDocument();
    const big = new File(['x'], 'cv.pdf', { type: 'application/pdf' });
    Object.defineProperty(big, 'size', { value: 4 * 1024 * 1024 + 1 });
    fireEvent.change(input, { target: { files: [big] } });
    expect(await screen.findByText('Files must be 4 MB or smaller.')).toBeInTheDocument();
    expect(writes()).toHaveLength(0);

    fireEvent.change(input, { target: { files: [new File(['%PDF'], 'ada.pdf', { type: 'application/pdf' })] } });
    expect(await screen.findByText(/ada\.pdf/)).toBeInTheDocument(); // from the refetched profile
    expect(writes('POST /me/cv')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();
    expect(screen.queryByText(/Local only/)).toBeNull();
  });

  it('removes the CV with one DELETE and shows the server state', async () => {
    profile.cvFile = { name: 'ada.pdf', sizeKb: 12, addedAt: '2026-11-29T10:00:00.000Z' };
    routes['DELETE /me/cv'] = () => {
      profile.cvFile = null;
      return ok(null);
    };
    wrap(<CvPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByText(/ada\.pdf/)).toBeNull());
    expect(writes('DELETE /me/cv')).toHaveLength(1);
  });
});

describe('onboarding (API mode)', () => {
  it('an already-onboarded user is told so, and nothing is submitted', async () => {
    wrap(<OnboardingPage />);
    expect(await screen.findByText(/Your profile is already set up/)).toBeInTheDocument();
    expect(writes()).toHaveLength(0);
  });

  it('completes through POST /me/onboarding and confirms from the refreshed session', async () => {
    onboarded = false;
    routes['POST /me/onboarding'] = (init) => {
      const body = JSON.parse(String(init.body));
      expect(body).not.toHaveProperty('id');
      expect(body).not.toHaveProperty('cvFile');
      expect(body).toMatchObject({ homeDistrict: 'tech', interests: ['data'] });
      onboarded = true;
      return ok({ xp: { award: 50, reason: 'profile-complete' } });
    };
    wrap(<OnboardingPage />);
    expect(await screen.findByText('Set up your Grooveli identity')).toBeInTheDocument();
    for (let i = 0; i < 10 && !screen.queryByRole('button', { name: 'Create my profile' }); i++) {
      await userEvent.click(screen.getByRole('button', { name: /^Next|Continue/ }));
    }
    await userEvent.click(screen.getByRole('button', { name: 'Create my profile' }));
    expect(await screen.findByText(/Welcome to Grooveli, Ada!/)).toBeInTheDocument();
    expect(writes('POST /me/onboarding')).toHaveLength(1);
    expect(calls.filter((c) => c.key === 'GET /auth/session').length).toBeGreaterThan(1);
  });
});

describe('privacy (API mode)', () => {
  it('patches only the changed privacy field (never blocked ids) and shows the server answer', async () => {
    const privacy = { presenceVisibility: 'everyone', showInEventAttendees: true, allowInvitations: 'everyone', allowMessages: 'connections', profileDiscoverable: true, blockedIds: ['p9'] };
    routes['GET /me/privacy'] = () => ok(privacy);
    routes['PATCH /me/privacy'] = (init) => ok({ ...privacy, ...JSON.parse(String(init.body)) });
    wrap(<SettingsPage />);
    await userEvent.selectOptions(await screen.findByLabelText('Who can message me'), 'nobody');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(writes('PATCH /me/privacy')).toHaveLength(1));
    expect(JSON.parse(String(writes('PATCH /me/privacy')[0]!.init.body))).toEqual({ allowMessages: 'nobody' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled());
  });
});
