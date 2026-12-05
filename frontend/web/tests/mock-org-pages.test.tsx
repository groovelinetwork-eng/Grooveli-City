/**
 * Regression (Steps 5–9): pages shared by both modes must render in mock mode,
 * where there is no API auth provider. Org onboarding and the members page
 * once called API-only hooks unconditionally and crashed; the HR pages use
 * mode-split hooks that must stay on the demo store in mock mode.
 *
 * Mock mode is forced here, so an API-mode environment variable from another
 * run can't leak into this file.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/config')>();
  return { config: { ...actual.config, dataMode: 'mock' } };
});
vi.mock('next/navigation', () => ({
  usePathname: () => '/org',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const { config } = await import('@/lib/config');
const { getService } = await import('@/lib/services');
const { QueryProvider } = await import('@/components/query-provider');
const OrgOnboardingPage = (await import('@/app/onboarding/organization/page')).default;
const MembersPage = (await import('@/app/org/members/page')).default;
const PeoplePage = (await import('@/app/org/people/page')).default;
const LeavePage = (await import('@/app/org/hr/leave/page')).default;
const PerformancePage = (await import('@/app/org/hr/performance/page')).default;
const MePage = (await import('@/app/org/me/page')).default;
const SalaryPage = (await import('@/app/org/payroll/page')).default;
const RunPage = (await import('@/app/org/payroll/run/page')).default;
const StructuresPage = (await import('@/app/org/payroll/structures/page')).default;
const EngagementPage = (await import('@/app/org/engagement/page')).default;
const SurveysPage = (await import('@/app/org/engagement/surveys/page')).default;
const RecognitionPage = (await import('@/app/org/engagement/recognition/page')).default;
const ActivitiesPage = (await import('@/app/org/engagement/activities/page')).default;
const AnalyticsPage = (await import('@/app/org/analytics/page')).default;
const fetchSpy = vi.spyOn(globalThis, 'fetch');

describe('mock mode (no API auth provider)', () => {
  it('runs in mock mode', () => expect(config.dataMode).toBe('mock'));

  it('organisation onboarding renders its form for the org-admin persona', async () => {
    await getService().auth.signInDemo('org-admin');
    render(<QueryProvider><OrgOnboardingPage /></QueryProvider>);
    expect(await screen.findByLabelText(/Organisation name/)).toBeInTheDocument();
  });

  it('the members page renders the demo members without touching API services', async () => {
    await getService().auth.signInDemo('org-admin');
    render(<QueryProvider><MembersPage /></QueryProvider>);
    expect(await screen.findByRole('table', { name: 'Organisation members' })).toBeInTheDocument();
    expect(screen.getByLabelText('Search members')).toBeInTheDocument();
  });

  it('HR pages render demo data for the HR manager persona', async () => {
    await getService().auth.signInDemo('hr-manager');
    const people = render(<QueryProvider><PeoplePage /></QueryProvider>);
    expect(await screen.findByRole('table', { name: 'Employees' })).toBeInTheDocument();
    people.unmount();
    const leave = render(<QueryProvider><LeavePage /></QueryProvider>);
    expect(await screen.findByRole('table', { name: 'Leave requests' })).toBeInTheDocument();
    expect(screen.getByText('Balance after')).toBeInTheDocument(); // demo-only column kept in mock mode
    leave.unmount();
    render(<QueryProvider><PerformancePage /></QueryProvider>);
    expect(await screen.findByRole('table', { name: 'Performance reviews' })).toBeInTheDocument();
  });

  it('self-service renders the demo employee persona', async () => {
    await getService().auth.signInDemo('employee');
    render(<QueryProvider><MePage /></QueryProvider>);
    expect(await screen.findByRole('heading', { name: 'My workplace' })).toBeInTheDocument();
  });

  it('payroll pages keep the simulated demo journey for the payroll officer persona', async () => {
    await getService().auth.signInDemo('payroll-officer');
    const salary = render(<QueryProvider><SalaryPage /></QueryProvider>);
    expect(await screen.findByRole('table', { name: 'Salary records' })).toBeInTheDocument();
    expect(screen.getByText('Monthly base total')).toBeInTheDocument(); // demo-only summary kept in mock mode
    expect(screen.getAllByText(/Payroll preview only/).length).toBeGreaterThan(0); // the demo disclaimer
    salary.unmount();
    const run = render(<QueryProvider><RunPage /></QueryProvider>);
    expect(await screen.findByLabelText('Pay period')).toBeInTheDocument(); // the demo period picker
    run.unmount();
    render(<QueryProvider><StructuresPage /></QueryProvider>);
    expect(await screen.findByRole('table', { name: 'Pay components' })).toBeInTheDocument();
  });

  it('engagement and analytics keep their demo journeys for the org-admin persona', async () => {
    await getService().auth.signInDemo('org-admin');
    const views: [React.ReactNode, () => Promise<unknown>][] = [
      [<EngagementPage key="e" />, () => screen.findByRole('heading', { name: 'Announcements & communication' })],
      [<SurveysPage key="s" />, () => screen.findByRole('heading', { name: 'Engagement surveys' })],
      [<RecognitionPage key="r" />, () => screen.findByRole('heading', { name: 'Recognition' })],
      [<ActivitiesPage key="a" />, () => screen.findByRole('heading', { name: 'Team activities & events' })],
      [<AnalyticsPage key="w" />, () => screen.findByText(/Synthetic analytics/)],
    ];
    for (const [ui, find] of views) {
      const r = render(<QueryProvider>{ui}</QueryProvider>);
      expect(await find()).toBeInTheDocument();
      r.unmount();
    }
  });

  it('analytics charts hires and exits as two series from the workforce history (Assignment 10.1)', async () => {
    await getService().auth.signInDemo('org-admin');
    const r = render(<QueryProvider><AnalyticsPage /></QueryProvider>);
    // Kestrel Systems fixture, June 2026: 2 hires, 1 exit (previously drawn only as a net bar of 1).
    expect(await screen.findByRole('img', { name: /^Hires and exits by month: 06 Hires 2, Exits 1; 07 Hires 1, Exits 0;/ })).toBeInTheDocument();
    r.unmount();
  });

  it('never called the API in mock mode', () => {
    expect(fetchSpy.mock.calls.filter(([u]) => String(u).includes('/api/v1'))).toHaveLength(0);
  });
});
