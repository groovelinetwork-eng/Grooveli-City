import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { ok } from '../common/responses';
import { ZodPipe } from '../common/zod';
import { AuthContext, CurrentAuth } from './auth.decorators';
import { SessionService } from './session.service';

const TicketBody = z.object({ channel: z.enum(['games', 'presence']) }).strict();

/** One-time tickets for opening the live channels from behind the frontend's API proxy. */
@Controller('realtime')
export class RealtimeController {
  constructor(private readonly sessions: SessionService) {}

  @HttpCode(201)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Post('tickets')
  ticket(@CurrentAuth() auth: AuthContext, @Body(new ZodPipe(TicketBody)) body: z.infer<typeof TicketBody>) {
    return ok(this.sessions.issueTicket(auth.session.id, body.channel), 'Ticket issued');
  }
}
