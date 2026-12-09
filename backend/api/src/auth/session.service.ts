import { Injectable } from '@nestjs/common';
import type { Session, User } from '@prisma/client';
import type { Request, Response } from 'express';
import { newToken, sha256 } from '../common/crypto';
import { env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';

export type WsChannel = 'games' | 'presence';
export const WS_TICKET_TTL_MS = 60_000;

export const SESSION_COOKIE = 'grooveli_session';
const DAY = 24 * 60 * 60 * 1000;
/** Extend the session at most once an hour to keep writes low. */
const SLIDE_EVERY_MS = 60 * 60 * 1000;

/**
 * Server-side sessions: the cookie holds a random token, the database holds
 * only its SHA-256. Revoking a row signs that device out immediately.
 */
@Injectable()
export class SessionService {
  constructor(private readonly prisma: PrismaService) {}

  private ttlMs() {
    return env().SESSION_TTL_DAYS * DAY;
  }

  private setCookie(res: Response, token: string, expiresAt: Date) {
    const e = env();
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      secure: e.cookieSecure,
      sameSite: 'lax',
      path: '/',
      expires: expiresAt,
      ...(e.COOKIE_DOMAIN ? { domain: e.COOKIE_DOMAIN } : {}),
    });
  }

  clearCookie(res: Response) {
    const e = env();
    res.clearCookie(SESSION_COOKIE, {
      httpOnly: true,
      secure: e.cookieSecure,
      sameSite: 'lax',
      path: '/',
      ...(e.COOKIE_DOMAIN ? { domain: e.COOKIE_DOMAIN } : {}),
    });
  }

  async create(userId: string, req: Request, res: Response): Promise<Session> {
    const token = newToken();
    const expiresAt = new Date(Date.now() + this.ttlMs());
    const session = await this.prisma.session.create({
      data: {
        userId,
        tokenHash: sha256(token),
        expiresAt,
        ip: req.ip ?? null,
        userAgent: req.header('user-agent')?.slice(0, 300) ?? null,
      },
    });
    this.setCookie(res, token, expiresAt);
    return session;
  }

  /** Session + user for the request's cookie, or null. Slides the expiry. */
  async resolve(req: Request, res: Response): Promise<{ session: Session; user: User } | null> {
    const token = (req.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE];
    if (!token || token.length > 100) return null;

    const session = await this.prisma.session.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    const now = Date.now();
    if (!session || session.revokedAt || session.expiresAt.getTime() <= now || session.user.deletedAt || session.user.suspendedAt) {
      if (session) this.clearCookie(res);
      return null;
    }

    if (now - session.lastSeenAt.getTime() > SLIDE_EVERY_MS) {
      const expiresAt = new Date(now + this.ttlMs());
      await this.prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date(now), expiresAt } });
      this.setCookie(res, token, expiresAt);
      session.expiresAt = expiresAt;
    }

    const { user, ...rest } = session;
    return { session: rest, user };
  }

  // ── WebSocket tickets ────────────────────────────────────────────────────
  // Browsers behind the frontend's same-origin proxy can't send the session cookie to the
  // API host (the proxy can't carry WebSockets). They get a short-lived, single-use ticket
  // through the proxy and connect to the API host with it. Kept in memory: one API instance
  // (move to Redis with the rate limits before running several).
  private readonly tickets = new Map<string, { sessionId: string; channel: WsChannel; expiresAt: number }>();

  issueTicket(sessionId: string, channel: WsChannel): { ticket: string; expiresAt: string } {
    const now = Date.now();
    for (const [k, t] of this.tickets) if (t.expiresAt <= now) this.tickets.delete(k);
    const ticket = newToken();
    const expiresAt = now + WS_TICKET_TTL_MS;
    this.tickets.set(sha256(ticket), { sessionId, channel, expiresAt });
    return { ticket, expiresAt: new Date(expiresAt).toISOString() };
  }

  /** The user for a ticket, used once. Null if unknown, used, expired, for another channel, or the login has ended. */
  async userForTicket(ticket: string | null | undefined, channel: WsChannel): Promise<User | null> {
    if (!ticket || ticket.length > 100) return null;
    const key = sha256(ticket);
    const t = this.tickets.get(key);
    this.tickets.delete(key);
    if (!t || t.channel !== channel || t.expiresAt <= Date.now()) return null;
    const session = await this.prisma.session.findUnique({ where: { id: t.sessionId }, include: { user: true } });
    if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now() || session.user.deletedAt || session.user.suspendedAt) return null;
    return session.user;
  }

  /** Session lookup for non-HTTP transports (WebSocket upgrade). Does not slide the cookie. */
  async userForToken(token: string | undefined): Promise<User | null> {
    if (!token || token.length > 100) return null;
    const session = await this.prisma.session.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now() || session.user.deletedAt || session.user.suspendedAt) return null;
    return session.user;
  }

  async revoke(sessionId: string) {
    await this.prisma.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async revokeAllForUser(userId: string, exceptSessionId?: string) {
    await this.prisma.session.updateMany({
      where: { userId, revokedAt: null, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) },
      data: { revokedAt: new Date() },
    });
  }
}
