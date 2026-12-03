import { GAME_IDS, type GameListing } from '../services/games';

/** The mock catalogue is explicitly synthetic; API mode uses the domain query. */
export const MOCK_GAME_LISTINGS: GameListing[] = GAME_IDS.map((id) => ({ id, availability: 'coming-soon' }));
