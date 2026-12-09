import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { User } from '@prisma/client';
import type { Response } from 'express';
import { z } from 'zod';
import { ApiRequest, CurrentUser, PlatformAdmin, Public } from '../auth/auth.decorators';
import { ApiError } from '../common/api-exception.filter';
import { ok } from '../common/responses';
import { ZodPipe, zId } from '../common/zod';
import { GAME_IDS, GamesService } from './games.service';

const gamePipe = new ZodPipe(z.enum(GAME_IDS));
const idPipe = new ZodPipe(zId);
const SessionBody = z
  .object({
    mode: z.enum(['invite-friend', 'matchmaking', 'solo-challenge', 'practice']),
    /** Optional clocks for invite-friend games [added]. Matchmaking always uses the game's default. */
    timeControl: z.object({ initialSeconds: z.number().int().min(60).max(3600), incrementSeconds: z.number().int().min(0).max(60) }).strict().optional(),
  })
  .strict();
const MoveBody = z.object({ move: z.unknown(), expectedSeq: z.number().int().min(0).optional() }).strict();
const DrawBody = z.object({ action: z.enum(['offer', 'accept', 'decline']) }).strict();
const InviteBody = z.object({ connectionId: zId }).strict();
const SESSION_STATUSES = ['waiting', 'active', 'finished', 'cancelled'];
const AvailabilityBody = z.object({ availability: z.enum(['coming-soon', 'available', 'maintenance']), message: z.string().trim().max(200).optional() }).strict();

/** Game responses are NOT wrapped in the envelope (the city reads them directly); errors still are. */
@Controller('games')
export class GamesController {
  constructor(private readonly games: GamesService) {}

  @Public()
  @Get()
  async list(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'public, max-age=60');
    return this.games.list();
  }

  @Post(':gameId/sessions')
  async create(@CurrentUser() user: User, @Param('gameId', gamePipe) gameId: (typeof GAME_IDS)[number], @Body(new ZodPipe(SessionBody)) body: z.infer<typeof SessionBody>, @Res({ passthrough: true }) res: Response) {
    res.status(201);
    return this.games.create(user, gameId, body.mode, body.timeControl);
  }

  @HttpCode(200)
  @Post(':gameId/matchmaking')
  async matchmake(@CurrentUser() user: User, @Param('gameId', gamePipe) gameId: (typeof GAME_IDS)[number]) {
    return this.games.matchmake(user, gameId);
  }

  @Post('sessions/:sessionId/invitations')
  async invite(@CurrentUser() user: User, @Param('sessionId', idPipe) id: string, @Body(new ZodPipe(InviteBody)) body: z.infer<typeof InviteBody>, @Res({ passthrough: true }) res: Response) {
    res.status(201);
    return this.games.invite(user, id, body.connectionId);
  }

  @HttpCode(200)
  @Post('sessions/:sessionId/join')
  async join(@CurrentUser() user: User, @Param('sessionId', idPipe) id: string) {
    return this.games.join(user, id);
  }

  /** Your waiting and active games (or ?status=waiting,active,finished,cancelled). [added] */
  @Get('sessions')
  async mySessions(@CurrentUser() user: User, @Query('status') status?: string) {
    const statuses = (status ?? 'waiting,active').split(',').map((s) => s.trim());
    if (!statuses.length || statuses.some((s) => !SESSION_STATUSES.includes(s))) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Invalid status', { status: `Use any of ${SESSION_STATUSES.join(', ')}` });
    }
    return this.games.mySessions(user, statuses);
  }

  /** Invitations to games still waiting for players. [added] */
  @Get('invitations')
  async invitations(@CurrentUser() user: User) {
    return this.games.invitations(user);
  }

  /** Decline (remove) an invitation. [added] */
  @HttpCode(200)
  @Post('invitations/:inviteId/decline')
  async decline(@CurrentUser() user: User, @Param('inviteId', idPipe) inviteId: string) {
    return this.games.declineInvitation(user, inviteId);
  }

  /** Leave a game that hasn't started; the host (or last player) cancels it. [added] */
  @HttpCode(200)
  @Post('sessions/:sessionId/leave')
  async leave(@CurrentUser() user: User, @Param('sessionId', idPipe) id: string) {
    return this.games.leave(user, id);
  }

  @Get('sessions/:sessionId')
  async get(@CurrentUser() user: User, @Param('sessionId', idPipe) id: string) {
    return this.games.get(user, id);
  }

  /** Make a move. The server checks it's your turn and that the move is legal. [added] */
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @HttpCode(200)
  @Post('sessions/:sessionId/moves')
  async move(@CurrentUser() user: User, @Param('sessionId', idPipe) id: string, @Body(new ZodPipe(MoveBody)) body: z.infer<typeof MoveBody>) {
    return this.games.act(user, id, { type: 'move', move: body.move }, body.expectedSeq);
  }

  /** Every action so far, in order. [added] */
  @Get('sessions/:sessionId/moves')
  async moves(@CurrentUser() user: User, @Param('sessionId', idPipe) id: string) {
    return this.games.moves(user, id);
  }

  /** Start a waiting game before every seat is filled (Ludo: 2–4 players). [added] */
  @HttpCode(200)
  @Post('sessions/:sessionId/start')
  async start(@CurrentUser() user: User, @Param('sessionId', idPipe) id: string) {
    return this.games.start(user, id);
  }

  @HttpCode(200)
  @Post('sessions/:sessionId/resign')
  async resign(@CurrentUser() user: User, @Param('sessionId', idPipe) id: string) {
    return this.games.act(user, id, { type: 'resign' });
  }

  /** Offer, accept or decline a draw. [added] */
  @HttpCode(200)
  @Post('sessions/:sessionId/draw')
  async draw(@CurrentUser() user: User, @Param('sessionId', idPipe) id: string, @Body(new ZodPipe(DrawBody)) body: z.infer<typeof DrawBody>) {
    return this.games.act(user, id, { type: `${body.action}-draw` as 'offer-draw' | 'accept-draw' | 'decline-draw' });
  }

  @Get('sessions/:sessionId/result')
  async result(@CurrentUser() user: User, @Param('sessionId', idPipe) id: string) {
    return this.games.result(user, id);
  }
}

@Controller('platform/games')
export class GamesAdminController {
  constructor(private readonly games: GamesService) {}

  @PlatformAdmin()
  @Put(':gameId')
  async setAvailability(@Param('gameId', gamePipe) gameId: (typeof GAME_IDS)[number], @CurrentUser() user: User, @Body(new ZodPipe(AvailabilityBody)) body: z.infer<typeof AvailabilityBody>, @Req() req: ApiRequest) {
    return ok(await this.games.setAvailability(gameId, body.availability, body.message, { user, ip: req.ip }));
  }
}
