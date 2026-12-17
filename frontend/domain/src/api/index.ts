/**
 * @grooveli/frontend-domain/api — browser-safe API integration foundation
 * shared by @grooveli/web and @grooveli/city.
 *
 * Server-only pieces (the operation catalogue and the same-origin proxy)
 * live at @grooveli/frontend-domain/api/proxy and must not be imported here,
 * so private route names never reach the city bundle.
 */
export type { paths as ApiPathsSpec, components as ApiComponents } from './generated/openapi';
export * from './types';
export * from './errors';
export * from './connectivity';
export * from './client';
export * from './mode';
export * from './query';
export * from './session';
export * from './adapters';
export * from './services';
export * from './queries';
export * from './view-state';
export * from './timeouts';
export * from './auth';
export * from './account';
export * from './access';
export * from './session-epoch';
export * from './auth-channel';
export * from './candidate-jobs';
export * from './candidate-applications';
export * from './candidate-profile';
export * from './career';
export * from './assistant';
export * from './organization';
export * from './recruitment';
export * from './hr';
export * from './payroll';
export * from './engagement';
export * from './social';
export * from './games';
export * from './games-sync';
export * from './games-realtime';
export * from './presence-realtime';
export type { OperationInfo } from './operation-info';
