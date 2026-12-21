import { and, eq } from 'drizzle-orm';
import type { RequestHandler, Response } from 'express';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { users } from '../db/schema.js';
import type { Ctx } from '../domain/userData.js';
import { sendError } from '../http/errors.js';
import type { GenieTokens } from './genieTokens.js';
import { authenticateMcpToken } from './mcpTokens.js';
import { readSession, SESSION_COOKIE } from './session.js';

/** The signed-in user, set by one of the middlewares below. */
export const ctxOf = (res: Response): Ctx => res.locals.ctx as Ctx;

/** Web requests: the session cookie, for a user that still exists. */
export function requireSession(db: Db, config: Config): RequestHandler {
  return async (req, res, next) => {
    const cookies = req.cookies as Record<string, unknown> | undefined;
    const session = await readSession(config, cookies?.[SESSION_COOKIE]);
    const [user] = session
      ? await db
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.id, session.userId), eq(users.sessionVersion, session.version)))
      : [];
    if (!user) return sendError(res, 401, 'UNAUTHORIZED', 'Sign in first.');
    res.locals.ctx = { userId: user.id, source: 'rest' } satisfies Ctx;
    next();
  };
}

/**
 * A browser names the page a change comes from. Only the server's own pages and the listed web
 * apps may make one, so another site cannot act with the user's cookie. Clients that are not
 * browsers send no Origin.
 */
export function requireTrustedOrigin(config: Config): RequestHandler {
  return (req, res, next) => {
    const { origin } = req.headers;
    if (
      !origin ||
      ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ||
      config.CORS_ORIGINS.includes(origin) ||
      (URL.canParse(origin) && new URL(origin).host === req.headers.host)
    ) {
      return next();
    }
    sendError(res, 403, 'FORBIDDEN_ORIGIN', 'Requests from this origin are not allowed.');
  };
}

/** MCP requests: `Authorization: Bearer <token>`. The cookie is never accepted here. */
export function requireMcpToken(
  db: Db,
  config: Config,
  /** Genie's own tokens, which are in memory only. */
  genie?: GenieTokens,
): RequestHandler {
  return async (req, res, next) => {
    const match = /^Bearer +(\S+)\s*$/i.exec(req.headers.authorization ?? '');
    const ofGenie = match ? (genie?.userOf(match[1]!) ?? null) : null;
    const userId =
      ofGenie ?? (match ? await authenticateMcpToken(db, match[1]!, config.TOKEN_PEPPER) : null);
    if (!userId) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="twiggy"');
      return sendError(res, 401, 'UNAUTHORIZED', 'A valid bearer token is required.', {
        hint: 'Create a token on the Connect page and send it as "Authorization: Bearer <token>".',
      });
    }
    res.locals.ctx = { userId, source: ofGenie ? 'genie' : 'mcp' } satisfies Ctx;
    next();
  };
}
