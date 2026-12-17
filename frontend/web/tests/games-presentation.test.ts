import { describe, expect, it } from 'vitest';
import { chessCapturedBy, draughtsCapturedBy } from '@/lib/games/multiplayer';
import { ludoStepPositions, ludoTopology, ludoWalk, type LudoTopology } from '@/lib/games/ludo';
import { directoryPlayers, parseInviteParams } from '@/lib/games/hub';
import { connectionPerson } from '@/lib/social-source';
import type { LudoBoardView } from '@grooveli/frontend-domain/api';

describe('captured pieces (from the server position)', () => {
  it('chess: nothing at the start; missing pieces count for the side that took them, most valuable first', () => {
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    expect(chessCapturedBy(start, 'w')).toEqual({ pieces: [], total: 0, points: 0 });
    // Black lost its queen and two pawns; White lost a knight.
    const fen = 'rnb1kbnr/pppppp2/8/8/8/8/PPPPPPPP/R1BQKBNR w KQkq - 0 9';
    expect(chessCapturedBy(fen, 'w')).toEqual({ pieces: [{ type: 'q', count: 1 }, { type: 'p', count: 2 }], total: 3, points: 11 });
    expect(chessCapturedBy(fen, 'b')).toEqual({ pieces: [{ type: 'n', count: 1 }], total: 1, points: 3 });
  });

  it('chess: a promoted queen is a pawn still on the board, not a captured one', () => {
    // White promoted a pawn to a second queen (7 pawns + 2 queens), Black took nothing.
    const fen = 'rnbqkbnr/pppppppp/8/8/8/8/1PPPPPPP/RNBQKBNR w KQkq - 0 3'; // one White pawn taken
    const promoted = '4k3/8/8/8/8/8/1PPPPPPP/RNBQKBNQ w - - 0 30'; // h1 rook gone, a pawn promoted to a second queen
    expect(chessCapturedBy(fen, 'b')!.total).toBe(1);
    expect(chessCapturedBy(promoted, 'b')).toEqual({ pieces: [{ type: 'r', count: 1 }], total: 1, points: 5 });
    expect(chessCapturedBy('not a fen', 'w')).toBeNull();
  });

  it('draughts: 20 pieces each; the count missing is what the other side took', () => {
    const fen = 'W:W31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48:B1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,K16,17';
    expect(draughtsCapturedBy(fen, 'w')).toEqual({ pieces: [], total: 3, points: 0 });
    expect(draughtsCapturedBy(fen, 'b')).toEqual({ pieces: [], total: 2, points: 0 });
    expect(draughtsCapturedBy('junk', 'w')).toBeNull();
  });
});

describe('ludo: walking a move square by square', () => {
  const topo = (ludoTopology({ loop: 52, homeColumn: 5, home: 56, startSquares: { red: 0, green: 13, yellow: 26, blue: 39 }, safeSquares: [0, 8, 13, 21, 26, 34, 39, 47] }) as { ok: true; topology: LudoTopology }).topology;

  it('lists every square passed, one step out of the yard, and never invents a route', () => {
    expect(ludoStepPositions(topo, 3, 8)).toEqual([4, 5, 6, 7, 8]);
    expect(ludoStepPositions(topo, -1, 0)).toEqual([0]);
    expect(ludoStepPositions(topo, 48, 53)).toEqual([49, 50, 51, 52, 53]); // into the home column
    expect(ludoStepPositions(topo, 54, 56)).toEqual([55, 56]); // home
    expect(ludoStepPositions(topo, 10, 4)).toEqual([4]); // backwards: a jump
    expect(ludoStepPositions(topo, 10, undefined)).toEqual([]);
  });

  it('builds view points from the last action, keeping captured tokens for the landing', () => {
    const board = {
      last: { seat: 'red', roll: 3, token: 1, from: 2, to: 5, captured: [{ seat: 'yellow', token: 0 }] },
    } as unknown as LudoBoardView;
    const walk = ludoWalk(topo, board, 0)!;
    expect(walk.colour).toBe('red');
    expect(walk.token).toBe(1);
    expect(walk.points).toHaveLength(4); // from + 3 steps
    expect(walk.captured).toEqual([{ colour: 'yellow', token: 0 }]);
    expect(ludoWalk(topo, { last: { seat: 'red', roll: 4 } } as unknown as LudoBoardView, 0)).toBeNull(); // a roll moves nothing
  });
});

describe('finding players to invite', () => {
  const people = [
    { id: 'a', name: 'Ada', headline: 'Engineer', district: 'tech', avatar: {}, interests: [] },
    { id: 'b', name: 'Ben', headline: 'Designer', district: 'creative', avatar: {}, interests: [] },
    { id: 'c', name: 'Chi', headline: '', district: 'plaza', avatar: {}, interests: [] },
    { id: 'me', name: 'Me', headline: '', district: 'plaza', avatar: {}, interests: [] },
  ] as never[];

  it('lists everyone who is not yet a connection, with any pending request', () => {
    const connections = [
      { profileId: 'a', status: 'connected' as const },
      { profileId: 'b', status: 'pending' as const, direction: 'received' as const },
    ];
    expect(directoryPlayers(connections, people, 'me')).toEqual([
      { id: 'b', name: 'Ben', headline: 'Designer', relation: 'received' },
      { id: 'c', name: 'Chi', headline: '', relation: 'none' },
    ]);
  });

  it('reads a city "Invite to play" link safely', () => {
    expect(parseInviteParams('?invite=user-ada&name=Ada%20Obi')).toEqual({ id: 'user-ada', name: 'Ada Obi' });
    expect(parseInviteParams('?invite=../../x&name=x')).toBeNull();
    expect(parseInviteParams('?name=x')).toBeNull();
  });

  it('names connection requests from the directory, never by their id', () => {
    expect(connectionPerson('b', undefined, people)).toEqual({ name: 'Ben', headline: 'Designer', known: true });
    expect(connectionPerson('c', people)).toEqual({ name: 'Chi', headline: null, known: true });
    expect(connectionPerson('zzz', people)).toEqual({ name: 'Grooveli member', headline: null, known: false });
  });
});
