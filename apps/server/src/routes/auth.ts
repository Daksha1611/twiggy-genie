import { loginSchema, signupSchema } from '@twiggy/shared';
import { Router } from 'express';
import { checkLogin, createAccount, endSessions } from '../auth/accounts.js';
import { endSession, readSession, SESSION_COOKIE, startSession } from '../auth/session.js';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import type { EventBus } from '../events/bus.js';
import { HttpError } from '../http/errors.js';

export function authRoutes(db: Db, config: Config, bus: EventBus): Router {
  const router = Router();

  router.post('/signup', async (req, res) => {
    const account = await createAccount(db, signupSchema.parse(req.body));
    if (!account) throw new HttpError(409, 'EMAIL_TAKEN', 'An account with this email exists.');
    const { user, version } = account;
    await startSession(res, config, { userId: user.id, version });
    res.status(201).json({ user });
  });

  router.post('/login', async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    const account = await checkLogin(db, email, password);
    // One message for both, so it does not say which emails have accounts.
    if (!account) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Wrong email or password.');
    const { user, version } = account;
    await startSession(res, config, { userId: user.id, version });
    res.json({ user });
  });

  router.post('/logout', async (req, res) => {
    const cookies = req.cookies as Record<string, unknown> | undefined;
    const session = await readSession(config, cookies?.[SESSION_COOKIE]);
    if (session && (await endSessions(db, session.userId, session.version))) {
      // Open streams were opened with a cookie that no longer counts.
      bus.closeUser(session.userId);
    }
    endSession(res, config);
    res.status(204).end();
  });

  return router;
}
