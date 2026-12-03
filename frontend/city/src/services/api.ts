/**
 * The city's API client and services (same canonical client as the web app).
 * Only public, city-safe operations are called from here; private business
 * workflows are dispatched to the web app as intents instead.
 */
import { createApiClient, createConnectivityMonitor, createServices, type FrontendServices } from '@grooveli/frontend-domain/api';
import { cityConfig } from '../app/config';

export const cityConnectivity = createConnectivityMonitor();

export const cityApiClient = createApiClient({
  baseUrl: cityConfig.apiBaseUrl,
  timeouts: { read: cityConfig.apiTimeoutMs },
  monitor: cityConnectivity,
  clientName: 'city',
});

let services: FrontendServices | null = null;

/** Services for the configured data mode; API mode never falls back to fixtures. */
export function getCityServices(): FrontendServices {
  services ??= createServices(cityConfig.dataMode, { client: cityApiClient });
  return services;
}
