import { HttpStatus, Injectable } from '@nestjs/common';
import { GameSession, Prisma, User } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/api-exception.filter';
import { NotificationService } from '../notifications/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { SocialService } from '../social/social.service';
import { PlayService } from './play.service';

export const GAME_IDS = ['chess', 'checkers', 'ludo', 'pool', 'puzzle'] as const;
export type GameId = (typeof GAME_IDS)[number];
export type GameMode = 'invite-friend' | 'matchmaking' | 'solo-challenge' | 'practice';
const MAX_PLAYERS: Record<GameId, number> = { chess: 2, checkers: 2, ludo: 4, pool: 2, puzzle: 1 };
type Actor = { user: User; ip?: string };
export type TimeControl = { initialSeconds: number; incrementSeconds: number };
/** Games that have a computer opponent for "solo-challenge". None yet. */
const HAS_BOT: Partial<Record<GameId, boolean>> = {};

/**
 * Game availability and session lifecycle (lobby, invites, matchmaking).
 * No betting or real money. Games with an engine (see engines/) are played
 * through PlayService; the rest stay "coming-soon".
 */
@Injectable()
export class GamesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly social: SocialService,
    private readonly notifications: NotificationService,
    private readonly audit: AuditService,
    private readonly play: PlayService,
  ) {}

  async list() {
    const rows = new Map((await this.prisma.gameAvailability.findMany()).map((r) => [r.gameId, r]));
    return {
      games: GAME_IDS.map((id) => {
        const r = rows.get(id);
        return { id, availability: r?.availability ?? 'coming-soon', ...(r?.message ? { message: r.message } : {}) };
      }),
    };
  }

  async setAvailability(gameId: GameId, availability: string, message: string | undefined, actor: Actor) {
    await this.prisma.gameAvailability.upsert({ where: { gameId }, create: { gameId, availability, message: message ?? null }, update: { availability, message: message ?? null } });
    await this.audit.record({ action: 'game.availability_changed', targetType: 'game', targetId: gameId, actorId: actor.user.id, ip: actor.ip, details: { availability } });
    return (await this.list()).games.find((g) => g.id === gameId)!;
  }

  private async assertAvailable(gameId: GameId) {
    const r = await this.prisma.gameAvailability.findUnique({ where: { gameId } });
    if (r?.availability !== 'available') {
      throw new ApiError(HttpStatus.CONFLICT, 'NOT_ALLOWED_IN_STATE', r?.availability === 'maintenance' ? 'This game is under maintenance' : 'This game is coming soon');
    }
  }

  private async toApi(s: GameSession & { players?: { userId: string }[] }, viewerId?: string) {
    const players = s.players ?? (await this.prisma.gameSessionPlayer.findMany({ where: { sessionId: s.id }, orderBy: { joinedAt: 'asc' } }));
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: players.map((p) => p.userId) } }, select: { id: true, displayName: true } })).map((u) => [u.id, u.displayName]));
    return {
      sessionId: s.id,
      gameId: s.gameId,
      status: s.status,
      players: players.map((p) => ({ playerId: p.userId, displayName: names.get(p.userId) ?? 'Player' })),
      ...(s.state !== null ? { state: this.play.view(s, viewerId) } : {}),
    };
  }

  async create(user: User, gameId: GameId, mode: GameMode, timeControl?: TimeControl) {
    await this.assertAvailable(gameId);
    if (mode === 'matchmaking') return this.matchmake(user, gameId);
    const solo = mode === 'solo-challenge' || mode === 'practice';
    if (!solo && MAX_PLAYERS[gameId] === 1) throw new ApiError(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'This game is single-player', { mode: 'Use solo-challenge or practice' });
    const hasEngine = !!this.play.engineFor(gameId);
    if (mode === 'solo-challenge' && hasEngine && MAX_PLAYERS[gameId] > 1 && !HAS_BOT[gameId]) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', "Playing against the computer isn't available for this game yet", { mode: 'Use practice, invite-friend or matchmaking' });
    }
    // Practice: one player controls every seat, no clock. Invite-friend: the chosen time control waits until the table fills.
    const state = solo ? this.play.initState(gameId, [user.id], mode === 'practice') : timeControl ? { timeControl } : null;
    const s = await this.prisma.gameSession.create({
      data: {
        gameId, mode, maxPlayers: solo ? 1 : MAX_PLAYERS[gameId], createdById: user.id, status: solo ? 'active' : 'waiting',
        ...(state ? { state: state as unknown as Prisma.InputJsonValue } : {}),
        players: { create: { userId: user.id } },
      },
      include: { players: true },
    });
    return this.toApi(s, user.id);
  }

  async matchmake(user: User, gameId: GameId) {
    await this.assertAvailable(gameId);
    if (MAX_PLAYERS[gameId] === 1) throw new ApiError(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'This game is single-player', { gameId: 'Single-player' });
    const blocked = await this.social.blockedIds(user.id);
    const session = await this.prisma.$transaction(async (tx) => {
      // Oldest open lobby with room, without the caller or anyone in a block with them. SKIP LOCKED avoids double-filling.
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT s.id FROM "GameSession" s
        WHERE s."gameId" = ${gameId} AND s.mode = 'matchmaking' AND s.status = 'waiting'
          AND (SELECT COUNT(*) FROM "GameSessionPlayer" p WHERE p."sessionId" = s.id) < s."maxPlayers"
          AND NOT EXISTS (SELECT 1 FROM "GameSessionPlayer" p WHERE p."sessionId" = s.id AND (p."userId" = ${user.id} OR p."userId" = ANY(${blocked}::text[])))
        ORDER BY s."createdAt" ASC LIMIT 1 FOR UPDATE SKIP LOCKED`;
      if (!rows.length) {
        return tx.gameSession.create({
          data: { gameId, mode: 'matchmaking', maxPlayers: MAX_PLAYERS[gameId], createdById: user.id, players: { create: { userId: user.id } } },
        });
      }
      await tx.gameSessionPlayer.create({ data: { sessionId: rows[0]!.id, userId: user.id } });
      return this.fillIfFull(tx, rows[0]!.id);
    });
    return this.toApi(session, user.id);
  }

  private async fillIfFull(tx: Prisma.TransactionClient, sessionId: string) {
    const s = await tx.gameSession.findUniqueOrThrow({ where: { id: sessionId }, include: { players: { orderBy: { joinedAt: 'asc' } } } });
    if (s.players.length >= s.maxPlayers && s.status === 'waiting') return this.activate(tx, s);
    return s;
  }

  /** Deals seats and starts the clocks. */
  private activate(tx: Prisma.TransactionClient, s: GameSession & { players: { userId: string }[] }) {
    const pending = (s.state as { timeControl?: TimeControl } | null)?.timeControl;
    const state = this.play.initState(s.gameId, s.players.map((p) => p.userId), false, pending);
    return tx.gameSession.update({
      where: { id: s.id },
      data: { status: 'active', ...(state ? { state: state as unknown as Prisma.InputJsonValue } : {}) },
      include: { players: { orderBy: { joinedAt: 'asc' } } },
    });
  }

  /**
   * Starts a waiting game before every seat is filled, for games that allow it
   * (Ludo: 2–4 players). Invite-friend: only the host. Matchmaking: any player.
   */
  async start(user: User, sessionId: string) {
    const session = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "GameSession" WHERE id = ${sessionId} FOR UPDATE`;
      const s = await tx.gameSession.findUnique({ where: { id: sessionId }, include: { players: { orderBy: { joinedAt: 'asc' } } } });
      if (!s || !s.players.some((p) => p.userId === user.id)) throw new ApiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Game session not found');
      if (s.status !== 'waiting') throw new ApiError(HttpStatus.CONFLICT, 'NOT_ALLOWED_IN_STATE', 'This game has already started');
      if (s.mode === 'invite-friend' && s.createdById !== user.id) throw new ApiError(HttpStatus.FORBIDDEN, 'FORBIDDEN', 'Only the host can start this game');
      const engine = this.play.engineFor(s.gameId);
      const min = engine?.minPlayers ?? s.maxPlayers;
      if (!engine || min >= s.maxPlayers) throw new ApiError(HttpStatus.CONFLICT, 'NOT_ALLOWED_IN_STATE', 'This game starts by itself when every seat is filled');
      if (s.players.length < min) throw new ApiError(HttpStatus.CONFLICT, 'NOT_ALLOWED_IN_STATE', `This game needs at least ${min} players`);
      return this.activate(tx, s);
    });
    return this.toApi(session, user.id);
  }

  private async session(sessionId: string) {
    const s = await this.prisma.gameSession.findUnique({ where: { id: sessionId }, include: { players: true } });
    if (!s) throw new ApiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Game session not found');
    return s;
  }

  async invite(user: User, sessionId: string, connectionId: string) {
    const s = await this.session(sessionId);
    if (!s.players.some((p) => p.userId === user.id)) throw new ApiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Game session not found');
    if (s.mode !== 'invite-friend' || s.status !== 'waiting') throw new ApiError(HttpStatus.CONFLICT, 'NOT_ALLOWED_IN_STATE', 'This session is not taking invitations');
    if (!(await this.social.areConnected(user.id, connectionId)) || (await this.social.isBlocked(user.id, connectionId))) {
      throw new ApiError(HttpStatus.FORBIDDEN, 'FORBIDDEN', 'You can only invite your connections');
    }
    let invite;
    try {
      invite = await this.prisma.gameInvite.create({ data: { sessionId, fromUserId: user.id, toUserId: connectionId } });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ApiError(HttpStatus.CONFLICT, 'CONFLICT', 'Already invited');
      throw err;
    }
    await this.notifications.notify(connectionId, {
      kind: 'social',
      title: 'Game invitation',
      body: `${user.displayName} invited you to play ${s.gameId}.`,
      href: `/city?gameSession=${encodeURIComponent(s.id)}&invite=${encodeURIComponent(invite.id)}`,
    });
    return { inviteId: invite.id };
  }

  async join(user: User, sessionId: string) {
    const session = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "GameSession" WHERE id = ${sessionId} FOR UPDATE`;
      const s = await tx.gameSession.findUnique({ where: { id: sessionId }, include: { players: true } });
      if (!s) throw new ApiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Game session not found');
      if (s.players.some((p) => p.userId === user.id)) return s;
      const invited = await tx.gameInvite.findUnique({ where: { sessionId_toUserId: { sessionId, toUserId: user.id } } });
      if (s.mode !== 'matchmaking' && !invited) throw new ApiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Game session not found');
      if (s.status !== 'waiting' || s.players.length >= s.maxPlayers) throw new ApiError(HttpStatus.CONFLICT, 'NOT_ALLOWED_IN_STATE', 'This session is full or has started');
      await tx.gameSessionPlayer.create({ data: { sessionId, userId: user.id } });
      return this.fillIfFull(tx, sessionId);
    });
    return this.toApi(session, user.id);
  }

  /** Invitations to games that are still waiting for players and that you haven't joined. */
  async invitations(user: User) {
    const rows = await this.prisma.gameInvite.findMany({
      where: { toUserId: user.id, session: { status: 'waiting', players: { none: { userId: user.id } } } },
      include: { session: { include: { players: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.fromUserId))] } }, select: { id: true, displayName: true } })).map((u) => [u.id, u.displayName]));
    return {
      invitations: rows.map((r) => ({
        inviteId: r.id,
        sessionId: r.sessionId,
        gameId: r.session.gameId,
        from: { playerId: r.fromUserId, displayName: names.get(r.fromUserId) ?? 'Player' },
        players: r.session.players.length,
        maxPlayers: r.session.maxPlayers,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  async declineInvitation(user: User, inviteId: string) {
    const deleted = await this.prisma.gameInvite.deleteMany({ where: { id: inviteId, toUserId: user.id } });
    if (!deleted.count) throw new ApiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invitation not found');
    return { inviteId, declined: true };
  }

  /** Your game sessions, newest activity first. Default: waiting and active. */
  async mySessions(user: User, statuses: string[]) {
    const rows = await this.prisma.gameSession.findMany({
      where: { status: { in: statuses }, players: { some: { userId: user.id } } },
      include: { players: { orderBy: { joinedAt: 'asc' } } },
      orderBy: { updatedAt: 'desc' },
      take: 50,
    });
    return { sessions: await Promise.all(rows.map((s) => this.toApi(s, user.id))) };
  }

  /**
   * Leave a game that hasn't started. The host of an invite-friend game, or the last
   * player in a lobby, cancels it; anyone else just leaves. Started games: resign instead.
   */
  async leave(user: User, sessionId: string) {
    const out = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "GameSession" WHERE id = ${sessionId} FOR UPDATE`;
      const s = await tx.gameSession.findUnique({ where: { id: sessionId }, include: { players: true } });
      if (!s || !s.players.some((p) => p.userId === user.id)) throw new ApiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Game session not found');
      if (s.status === 'active') throw new ApiError(HttpStatus.CONFLICT, 'NOT_ALLOWED_IN_STATE', 'This game has started: resign instead');
      if (s.status !== 'waiting') throw new ApiError(HttpStatus.CONFLICT, 'NOT_ALLOWED_IN_STATE', 'This game is already over');
      const others = s.players.filter((p) => p.userId !== user.id).map((p) => p.userId);
      if ((s.mode === 'invite-friend' && s.createdById === user.id) || others.length === 0) {
        await tx.gameSession.update({ where: { id: s.id }, data: { status: 'cancelled', finishedAt: new Date() } });
        await tx.gameInvite.deleteMany({ where: { sessionId: s.id } });
        for (const id of others) {
          await this.notifications.notify(id, { kind: 'social', title: 'Game cancelled', body: `${user.displayName} cancelled the ${s.gameId} game.`, href: '/city' }, tx);
        }
        return { sessionId: s.id, status: 'cancelled' as const };
      }
      await tx.gameSessionPlayer.delete({ where: { sessionId_userId: { sessionId: s.id, userId: user.id } } });
      return { sessionId: s.id, status: 'left' as const };
    });
    await this.audit.record({ action: out.status === 'cancelled' ? 'game.cancelled' : 'game.left', targetType: 'game_session', targetId: sessionId, actorId: user.id });
    return out;
  }

  async get(user: User, sessionId: string) {
    const s = await this.session(sessionId);
    if (!s.players.some((p) => p.userId === user.id)) throw new ApiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Game session not found');
    return this.toApi(s, user.id);
  }

  /** The session as `viewerId` sees it (used by the live channel). */
  async viewFor(sessionId: string, viewerId: string) {
    return this.get({ id: viewerId } as User, sessionId);
  }

  /** Whether `userId` is a player in the session. */
  async isPlayer(sessionId: string, userId: string) {
    return !!(await this.prisma.gameSessionPlayer.findUnique({ where: { sessionId_userId: { sessionId, userId } } }));
  }

  async act(user: User, sessionId: string, action: Parameters<PlayService['act']>[2], expectedSeq?: number) {
    await this.play.act(user.id, sessionId, action, expectedSeq);
    return this.get(user, sessionId);
  }

  async moves(user: User, sessionId: string) {
    const s = await this.session(sessionId);
    if (!s.players.some((p) => p.userId === user.id)) throw new ApiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Game session not found');
    return { sessionId, moves: await this.play.moves(sessionId) };
  }

  async result(user: User, sessionId: string) {
    const s = await this.session(sessionId);
    if (!s.players.some((p) => p.userId === user.id)) throw new ApiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Game session not found');
    if (s.status !== 'finished' || !s.result || !s.finishedAt) throw new ApiError(HttpStatus.CONFLICT, 'NOT_ALLOWED_IN_STATE', 'This game has not finished');
    const outcomes = (s.result as { outcomes?: Record<string, string> }).outcomes ?? {};
    return { sessionId: s.id, gameId: s.gameId, outcome: outcomes[user.id] ?? 'abandoned', finishedAt: s.finishedAt.toISOString() };
  }
}
