import { cityConfig } from './config';

/**
 * Remaining fixture-only career guidance stays out of API mode. Public city
 * projections are supplied separately by the generated API queries.
 */
export const CITY_API_MODE = cityConfig.dataMode === 'api';
export const CITY_CAREER_FIXTURES_PENDING = CITY_API_MODE;

export const PENDING_TITLE = 'Career guidance in Grooveli web';
export const PENDING_TEXT = 'This city experience does not provide mission progress or personalised career advice. Open Grooveli web for those workflows.';
/** Short line for 3D screens. */
export const PENDING_SCREEN_TEXT = 'Open Grooveli web for details';
