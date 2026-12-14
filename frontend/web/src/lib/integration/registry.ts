/**
 * Route → feature integration registry (machine-readable part of
 * frontend/docs/integration/FEATURE_INVENTORY.md).
 *
 * In API mode, a route whose feature is not yet integrated renders an honest
 * "integration pending" state instead of mock business records. Mock mode is
 * unaffected. Update an entry's status when its stage ships.
 */
export type IntegrationStatus =
  /** Uses the backend in API mode. */
  | 'integrated'
  /** Not yet connected; API mode shows the pending state. */
  | 'pending'
  /** Some operations integrated, others pending (the page handles each). */
  | 'partial'
  /** The backend has no supporting capability yet. */
  | 'backend-unavailable'
  /** Static content or client-only behaviour; identical in both modes. */
  | 'frontend-only'
  /** Out of the current roadmap. */
  | 'deferred';

export interface FeatureIntegration {
  id: string;
  label: string;
  /** Integration roadmap stage (1–12) that owns it; null when not applicable. */
  stage: number | null;
  status: IntegrationStatus;
}

export const FEATURES = {
  marketing: { id: 'marketing', label: 'Home page', stage: 3, status: 'integrated' },
  staticContent: { id: 'static-content', label: 'About, help and legal pages', stage: null, status: 'frontend-only' },
  devHarness: { id: 'dev-harness', label: 'Integration harness (development only)', stage: 1, status: 'frontend-only' },
  auth: { id: 'auth', label: 'Sign in, sign up and account recovery', stage: 2, status: 'integrated' },
  routing: { id: 'session-routing', label: 'Workspace routing', stage: 2, status: 'integrated' },
  account: { id: 'account', label: 'Account and security', stage: 2, status: 'integrated' },
  organizationContext: { id: 'organization-context', label: 'Organisation selection', stage: 2, status: 'integrated' },
  accountHome: { id: 'account-home', label: 'Personal home (identity and memberships)', stage: 2, status: 'integrated' },
  orgHome: { id: 'org-home', label: 'Organisation home (roles and access)', stage: 2, status: 'integrated' },
  onboarding: { id: 'onboarding', label: 'Onboarding', stage: 3, status: 'pending' },
  publicJobs: { id: 'public-jobs', label: 'Job discovery', stage: 3, status: 'integrated' },
  publicOrganizations: { id: 'public-organizations', label: 'Company profiles', stage: 3, status: 'integrated' },
  candidateJobs: { id: 'candidate-jobs', label: 'Job matches and saved jobs', stage: 3, status: 'integrated' },
  candidateProfile: { id: 'candidate-profile', label: 'Candidate profile, CV, privacy and onboarding', stage: 3, status: 'integrated' },
  candidateApplications: { id: 'candidate-applications', label: 'Applications and interviews', stage: 3, status: 'integrated' },
  candidate: { id: 'candidate', label: 'Candidate workspace', stage: 3, status: 'pending' },
  careerDevelopment: { id: 'career-development', label: 'Missions, challenges, learning, skills and achievements', stage: 4, status: 'integrated' },
  career: { id: 'career', label: 'AI career centre and notifications', stage: 4, status: 'integrated' },
  organization: { id: 'organization', label: 'Organisation management', stage: 5, status: 'integrated' },
  orgHq: { id: 'org-hq', label: 'Virtual HQ management', stage: 11, status: 'pending' },
  recruitment: { id: 'recruitment', label: 'Recruitment', stage: 6, status: 'integrated' },
  hr: { id: 'hr', label: 'Human resources', stage: 7, status: 'integrated' },
  payroll: { id: 'payroll', label: 'Payroll (preview)', stage: 8, status: 'integrated' },
  engagement: { id: 'engagement', label: 'Employee engagement', stage: 9, status: 'integrated' },
  analytics: { id: 'analytics', label: 'Workforce analytics', stage: 9, status: 'integrated' },
  social: { id: 'social', label: 'Social and communities', stage: 10, status: 'integrated' },
  cityDirectory: { id: 'city-directory', label: 'City directory', stage: 11, status: 'integrated' },
  games: { id: 'games', label: 'Grooveli Games', stage: null, status: 'integrated' },
} as const satisfies Record<string, FeatureIntegration>;

/** Longest matching prefix wins. `exact` entries match only that path. */
const ROUTES: { prefix: string; exact?: boolean; feature: FeatureIntegration }[] = [
  { prefix: '/', exact: true, feature: FEATURES.marketing },
  { prefix: '/about', feature: FEATURES.staticContent },
  { prefix: '/help', feature: FEATURES.staticContent },
  { prefix: '/legal', feature: FEATURES.staticContent },
  { prefix: '/dev/integration', feature: FEATURES.devHarness },
  { prefix: '/login', feature: FEATURES.auth },
  { prefix: '/signup', feature: FEATURES.auth },
  { prefix: '/forgot-password', feature: FEATURES.auth },
  { prefix: '/reset-password', feature: FEATURES.auth },
  { prefix: '/verify-email', feature: FEATURES.auth },
  { prefix: '/account', feature: FEATURES.account },
  { prefix: '/select-organization', feature: FEATURES.organizationContext },
  { prefix: '/dashboard', feature: FEATURES.routing },
  { prefix: '/onboarding', feature: FEATURES.onboarding },
  { prefix: '/opportunities', feature: FEATURES.publicJobs },
  { prefix: '/companies', feature: FEATURES.publicOrganizations },
  { prefix: '/city-directory', feature: FEATURES.cityDirectory },
  { prefix: '/social', feature: FEATURES.social },
  { prefix: '/games', feature: FEATURES.games },
  { prefix: '/app', feature: FEATURES.candidate },
  { prefix: '/app', exact: true, feature: FEATURES.accountHome },
  { prefix: '/app/jobs', feature: FEATURES.candidateJobs },
  { prefix: '/app/applications', feature: FEATURES.candidateApplications },
  { prefix: '/app/profile', feature: FEATURES.candidateProfile },
  { prefix: '/app/cv', feature: FEATURES.candidateProfile },
  { prefix: '/app/settings', feature: FEATURES.candidateProfile },
  { prefix: '/onboarding/candidate', feature: FEATURES.candidateProfile },
  { prefix: '/app/interviews', feature: FEATURES.candidateApplications },
  { prefix: '/app/career-center', feature: FEATURES.career },
  { prefix: '/app/missions', feature: FEATURES.careerDevelopment },
  { prefix: '/app/learning', feature: FEATURES.careerDevelopment },
  { prefix: '/app/skills', feature: FEATURES.careerDevelopment },
  { prefix: '/app/achievements', feature: FEATURES.careerDevelopment },
  { prefix: '/app/notifications', feature: FEATURES.career },
  { prefix: '/org', feature: FEATURES.organization },
  { prefix: '/org', exact: true, feature: FEATURES.orgHome },
  { prefix: '/org/recruitment', feature: FEATURES.recruitment },
  { prefix: '/org/hq', feature: FEATURES.orgHq },
  { prefix: '/onboarding/organization', feature: FEATURES.organization },
  { prefix: '/invitations', feature: FEATURES.organization },
  { prefix: '/org/hr', feature: FEATURES.hr },
  { prefix: '/org/people', feature: FEATURES.hr },
  { prefix: '/org/me', feature: FEATURES.hr },
  { prefix: '/org/payroll', feature: FEATURES.payroll },
  { prefix: '/org/engagement', feature: FEATURES.engagement },
  { prefix: '/org/analytics', feature: FEATURES.analytics },
];

/** Unknown routes are treated as pending, so API mode never shows mock data by omission. */
const UNKNOWN: FeatureIntegration = { id: 'unregistered', label: 'This area', stage: null, status: 'pending' };

export function routeIntegration(pathname: string): FeatureIntegration {
  const path = pathname.replace(/\/+$/, '') || '/';
  let best: { len: number; feature: FeatureIntegration } | null = null;
  for (const r of ROUTES) {
    const matches = r.exact ? path === r.prefix : path === r.prefix || path.startsWith(`${r.prefix}/`);
    // Longest prefix wins; on a tie an exact entry beats a prefix entry.
    if (matches && (!best || r.prefix.length > best.len || (r.prefix.length === best.len && r.exact))) best = { len: r.prefix.length, feature: r.feature };
  }
  return best?.feature ?? UNKNOWN;
}

/** Whether the route may render its normal content in the given mode. */
export function canRenderInMode(feature: FeatureIntegration, mode: 'mock' | 'api'): boolean {
  if (mode === 'mock') return true;
  return feature.status === 'integrated' || feature.status === 'partial' || feature.status === 'frontend-only';
}
