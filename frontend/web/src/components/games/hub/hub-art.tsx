/**
 * Game artwork for Hub cards, invitation rows and session rows: the game's
 * cover scene (original vector art, see arena-art) in a framed box. Purely
 * decorative; the game's name is always given in text beside it.
 */
import type { GameId } from '@grooveli/frontend-domain/api';
import { GameCover } from '@/components/games/arena/arena-art';

export function GameCardArt({ gameId, size = 'cover' }: { gameId: GameId; size?: 'cover' | 'thumb' }) {
  return (
    <div className={`hub-art hub-art-${size} is-${gameId}`} aria-hidden="true">
      <GameCover gameId={gameId} />
    </div>
  );
}
