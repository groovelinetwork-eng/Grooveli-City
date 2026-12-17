/**
 * Which characters use the 3D model files (G06.3C), from VITE_CHARACTER_MODELS.
 * "off": the procedural Avatar everywhere, as before. Anything else, including unset:
 * the player is GRC-001 (NPCs, staff and crowds stay procedural).
 * Frontend-only and read-only: saved appearance is never written.
 */
export type CharacterModels = 'off' | 'player';

export function parseCharacterModels(raw: string | null | undefined): CharacterModels {
  return raw?.trim().toLowerCase() === 'off' ? 'off' : 'player';
}

export const CHARACTER_MODELS: CharacterModels = parseCharacterModels(import.meta.env.VITE_CHARACTER_MODELS);

/** Where the player's appearance came from (services/identity.ts CityIdentity['source']). */
export type AppearanceSource = 'bridge' | 'url' | 'guest' | 'session' | 'checking' | 'unavailable';

/**
 * Saved look wins (owner decision, G06.3C acceptance). GRC-001 is a single fixed look and cannot yet
 * show a saved skin tone, hair, outfit or accessory, so a player with a saved appearance keeps the
 * procedural avatar that shows it:
 *  - session (signed in), bridge (the web app's saved look) or url (?avatar= link) → saved look;
 *  - guest and unavailable (no saved look can be shown) → GRC-001;
 *  - checking (sign-in still resolving) → the default procedural look, so a signed-in player
 *    never flashes GRC-001 before their own appearance arrives.
 * Nothing is written or discarded; the saved AvatarConfig is passed through unchanged.
 */
export function playerUsesModel(source: AppearanceSource, flag: CharacterModels = CHARACTER_MODELS): boolean {
  if (flag === 'off') return false;
  return source === 'guest' || source === 'unavailable';
}
