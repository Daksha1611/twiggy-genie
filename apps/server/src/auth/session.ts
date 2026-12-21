/** The web session: a signed JWT in an httpOnly cookie. */
import type { CookieOptions, Response } from 'express';
import { jwtVerify, SignJWT } from 'jose';
import type { Config } from '../config.js';

export const SESSION_COOKIE = 'twiggy_session';
const LIFETIME_SECONDS = 7 * 24 * 60 * 60;

const key = (config: Config) => new TextEncoder().encode(config.JWT_SECRET);

const cookieOptions = (config: Config): CookieOptions => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: config.NODE_ENV === 'production',
  path: '/',
});

export interface Session {
  userId: string;
  /** Must match the user's current `sessionVersion`. */
  version: number;
}

export async function startSession(
  res: Response,
  config: Config,
  { userId, version }: Session,
): Promise<void> {
  const token = await new SignJWT({ ver: version })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${LIFETIME_SECONDS}s`)
    .sign(key(config));
  res.cookie(SESSION_COOKIE, token, {
    ...cookieOptions(config),
    maxAge: LIFETIME_SECONDS * 1000,
  });
}

export function endSession(res: Response, config: Config): void {
  res.clearCookie(SESSION_COOKIE, cookieOptions(config));
}

/**
 * What a session cookie claims, or null if it is missing, altered or expired. Whether the session
 * has since been ended is for the caller to check against the user.
 */
export async function readSession(config: Config, token: unknown): Promise<Session | null> {
  if (typeof token !== 'string') return null;
  try {
    const { payload } = await jwtVerify(token, key(config), {
      algorithms: ['HS256'],
      requiredClaims: ['sub', 'exp', 'ver'],
    });
    const { sub: userId, ver: version } = payload;
    return userId && typeof version === 'number' ? { userId, version } : null;
  } catch {
    return null;
  }
}
