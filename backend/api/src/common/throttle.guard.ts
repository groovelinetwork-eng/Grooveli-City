import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { env } from '../config/env';

export const PROXY_SECRET_HEADER = 'x-grooveli-proxy-secret';
export const PROXY_CLIENT_IP_HEADER = 'x-grooveli-client-ip';

const digest = (s: string) => createHash('sha256').update(s).digest();

/**
 * The visitor's IP. Requests from the frontend's API proxy all come from the proxy's
 * own addresses, so the proxy passes the visitor IP in a header, proven by a shared
 * secret. Without the secret (e.g. someone calling the API directly) the header is ignored.
 */
export function clientIp(req: { ip?: string; headers: Record<string, string | string[] | undefined> }): string {
  const secret = env().PROXY_SHARED_SECRET;
  const sent = req.headers[PROXY_SECRET_HEADER];
  const forwarded = req.headers[PROXY_CLIENT_IP_HEADER];
  if (secret && typeof sent === 'string' && typeof forwarded === 'string' && timingSafeEqual(digest(sent), digest(secret)) && isIP(forwarded.trim())) {
    return forwarded.trim();
  }
  return req.ip ?? 'unknown';
}

/**
 * Rate limits per signed-in user; signed-out requests per visitor IP. Runs after
 * SessionGuard (see AppModule), so it knows who is signed in.
 */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, any>): Promise<string> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const userId = req.auth?.user?.id as string | undefined;
    return userId ? `user:${userId}` : `ip:${clientIp(req as { ip?: string; headers: Record<string, string> })}`;
  }
}
