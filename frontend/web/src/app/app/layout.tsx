'use client';

import { AppShell, SessionGuard, type NavSection } from '@/components/shell/app-shell';
import { SiteHeader } from '@/components/shell/site-chrome';
import { IntegrationRouteGate } from '@/components/integration/states';
import { AuthBoundary } from '@/components/auth/auth-boundary';
import { config } from '@/lib/config';

const NAV: NavSection[] = [
  {
    title: 'Career',
    items: [
      { href: '/app', label: 'Dashboard', icon: '🏠', exact: true },
      { href: '/app/jobs', label: 'Find jobs', icon: '🔎' },
      { href: '/app/applications', label: 'Applications', icon: '📨' },
      { href: '/app/interviews', label: 'Interviews', icon: '🗓️' },
      { href: '/app/career-center', label: 'AI Career Center', icon: '🤖' },
    ],
  },
  {
    title: 'Growth',
    items: [
      { href: '/app/missions', label: 'Missions & XP', icon: '🎯' },
      { href: '/app/learning', label: 'Learning', icon: '🎓' },
      { href: '/app/skills', label: 'Skills', icon: '🧩' },
      { href: '/app/achievements', label: 'Achievements', icon: '🏆' },
    ],
  },
  {
    title: 'Identity',
    items: [
      { href: '/app/profile', label: 'Profile & avatar', icon: '🪪' },
      { href: '/app/cv', label: 'CV', icon: '📄' },
    ],
  },
  {
    title: 'Community',
    items: [
      { href: '/social', label: 'Events & communities', icon: '🎉' },
      { href: '/city-directory', label: 'City directory', icon: '🗺️' },
    ],
  },
  {
    title: 'Account',
    items: [
      { href: '/app/notifications', label: 'Notifications', icon: '🔔' },
      { href: '/app/settings', label: 'Settings & privacy', icon: '⚙️' },
    ],
  },
];

export default function CandidateLayout({ children }: { children: React.ReactNode }) {
  // API mode: real session → shell with real identity → per-page integration state (no demo persona).
  if (config.dataMode === 'api') {
    return (
      <AuthBoundary require="session" chrome={<SiteHeader />}>
        <AppShell nav={NAV} areaLabel="Your Grooveli">
          <IntegrationRouteGate>{children}</IntegrationRouteGate>
        </AppShell>
      </AuthBoundary>
    );
  }
  return (
    <IntegrationRouteGate chrome={<SiteHeader />}>
      <SessionGuard allow={(p) => p === 'candidate'}>
        <AppShell nav={NAV} areaLabel="Candidate workspace">
          {children}
        </AppShell>
      </SessionGuard>
    </IntegrationRouteGate>
  );
}
