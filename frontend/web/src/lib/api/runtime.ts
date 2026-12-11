/**
 * The web app's single API client, connectivity monitor and service set.
 * These objects hold no user data (the session lives in the browser's
 * httpOnly cookie), so sharing them per browser tab is safe. Cached server
 * data lives only in the per-app QueryClient (see query-provider.tsx).
 */
import { createApiClient, createAuthService, createAccountService, type AccountService, createSocialService, type SocialService, createGamesService, type GamesService, createCandidateJobsService, type CandidateJobsService, createCandidateApplicationsService, type CandidateApplicationsService, createCandidateProfileService, type CandidateProfileService, createCareerService, type CareerService, createAssistantService, type AssistantService, createOrganizationService, type OrganizationService, createRecruitmentService, type RecruitmentService, createHrService, type HrService, createPayrollService, type PayrollService, createEngagementService, type EngagementService, createConnectivityMonitor, createServices, type AuthService, type FrontendServices } from '@grooveli/frontend-domain/api';
import { config } from '../config';

export const connectivity = createConnectivityMonitor();

export const apiClient = createApiClient({
  baseUrl: config.apiBaseUrl,
  timeouts: { read: config.apiTimeoutMs },
  monitor: connectivity,
  clientName: 'web',
});

let services: FrontendServices | null = null;

/** Services for the configured data mode. API mode never falls back to mock data. */
export function getFrontendServices(): FrontendServices {
  services ??= createServices(config.dataMode, { client: apiClient, mock: { latencyMs: config.mockLatencyMs } });
  return services;
}

let auth: AuthService | null = null;

/**
 * Real authentication (API mode only). Mock mode keeps its demo persona
 * sign-in in lib/services; the two paths never mix.
 */
export function getAuthService(): AuthService {
  if (config.dataMode !== 'api') throw new Error('Real authentication is only available in API mode (NEXT_PUBLIC_DATA_MODE=api).');
  auth ??= createAuthService(apiClient);
  return auth;
}

let candidateJobs: CandidateJobsService | null = null;

/** Signed-in candidate job discovery (API mode only). */
export function getCandidateJobsService(): CandidateJobsService {
  if (config.dataMode !== 'api') throw new Error('Candidate job services are only available in API mode.');
  candidateJobs ??= createCandidateJobsService(apiClient);
  return candidateJobs;
}

let candidateApplications: CandidateApplicationsService | null = null;

/** Signed-in candidate applications, interviews, CV metadata and progress (API mode only). */
export function getCandidateApplicationsService(): CandidateApplicationsService {
  if (config.dataMode !== 'api') throw new Error('Candidate application services are only available in API mode.');
  candidateApplications ??= createCandidateApplicationsService(apiClient);
  return candidateApplications;
}

let candidateProfile: CandidateProfileService | null = null;

/** Signed-in candidate profile, onboarding, CV file and privacy (API mode only). */
export function getCandidateProfileService(): CandidateProfileService {
  if (config.dataMode !== 'api') throw new Error('Candidate profile services are only available in API mode.');
  candidateProfile ??= createCandidateProfileService(apiClient);
  return candidateProfile;
}

let career: CareerService | null = null;

/** Signed-in career development: missions, challenges, assessment, courses, achievements (API mode only). */
export function getCareerService(): CareerService {
  if (config.dataMode !== 'api') throw new Error('Career services are only available in API mode.');
  career ??= createCareerService(apiClient);
  return career;
}

let assistant: AssistantService | null = null;

/** Signed-in AI career assistant and notifications (API mode only). */
export function getAssistantService(): AssistantService {
  if (config.dataMode !== 'api') throw new Error('Assistant services are only available in API mode.');
  assistant ??= createAssistantService(apiClient);
  return assistant;
}

let organizations: OrganizationService | null = null;

/** Organisation management: onboarding, workspace, members, invitations, structure, subscription (API mode only). */
export function getOrganizationService(): OrganizationService {
  if (config.dataMode !== 'api') throw new Error('Organisation services are only available in API mode.');
  organizations ??= createOrganizationService(apiClient);
  return organizations;
}

let recruitment: RecruitmentService | null = null;

/** Employer recruitment (API mode only). */
export function getRecruitmentService(): RecruitmentService {
  if (config.dataMode !== 'api') throw new Error('Recruitment services are only available in API mode.');
  recruitment ??= createRecruitmentService(apiClient);
  return recruitment;
}

let hr: HrService | null = null;

/** Human resources (API mode only). */
export function getHrService(): HrService {
  if (config.dataMode !== 'api') throw new Error('HR services are only available in API mode.');
  hr ??= createHrService(apiClient);
  return hr;
}

let payroll: PayrollService | null = null;

/** Payroll previews and compensation (API mode only). */
export function getPayrollService(): PayrollService {
  if (config.dataMode !== 'api') throw new Error('Payroll services are only available in API mode.');
  payroll ??= createPayrollService(apiClient);
  return payroll;
}

let engagement: EngagementService | null = null;

/** Employee engagement and workforce analytics (API mode only). */
export function getEngagementService(): EngagementService {
  if (config.dataMode !== 'api') throw new Error('Engagement services are only available in API mode.');
  engagement ??= createEngagementService(apiClient);
  return engagement;
}

let social: SocialService | null = null;

/** Social, communities, events, messaging and safety (API mode only). */
export function getSocialService(): SocialService {
  if (config.dataMode !== 'api') throw new Error('Social services are only available in API mode.');
  social ??= createSocialService(apiClient);
  return social;
}

let games: GamesService | null = null;

/** Grooveli Games sessions, invitations, moves and live-channel tickets (API mode only; the catalogue is in getFrontendServices()). */
export function getGamesService(): GamesService {
  if (config.dataMode !== 'api') throw new Error('Playable games need the live Grooveli Games service (API mode).');
  games ??= createGamesService(apiClient);
  return games;
}

let account: AccountService | null = null;

/** Account export and deletion (API mode only). */
export function getAccountService(): AccountService {
  if (config.dataMode !== 'api') throw new Error('Account services are only available in API mode.');
  account ??= createAccountService(apiClient);
  return account;
}
