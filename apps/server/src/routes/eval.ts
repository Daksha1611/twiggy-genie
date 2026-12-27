/**
 * `POST /api/eval/token`: the exact contract the judges' tests use. `GET /api/eval/state`: what
 * that token's user did, for our own eval, behind `EVAL_ADMIN_KEY`.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { evalTokenSchema } from '@twiggy/shared';
import { Router } from 'express';
import { createEvalUser } from '../auth/accounts.js';
import { authenticateMcpToken } from '../auth/mcpTokens.js';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { createClock } from '../domain/clock.js';
import { evalState } from '../domain/evalState.js';
import { profileValues } from '../domain/profile.service.js';
import { sendError } from '../http/errors.js';

const digest = (text: string) => createHash('sha256').update(text).digest();

/** Short or example keys leave the route off rather than guessable. */
export const usableAdminKey = (key: string) => key.length >= 16 && !key.includes('change-me');

export function evalRoutes(db: Db, config: Config): Router {
  const router = Router();

  router.post('/token', async (req, res) => {
    const input = evalTokenSchema.parse(req.body);
    const values = profileValues(input);
    const token = await createEvalUser(
      db,
      { ...values, addressLine: `City centre, ${values.city}` },
      config.TOKEN_PEPPER,
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ token });
  });

  if (usableAdminKey(config.EVAL_ADMIN_KEY)) {
    const clock = createClock(config.CLOCK_OVERRIDE_IST);
    const wanted = digest(config.EVAL_ADMIN_KEY);
    router.get('/state', async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      // Compared as digests, so neither the key nor its length shows in the timing.
      if (!timingSafeEqual(digest(req.get('x-eval-admin-key') ?? ''), wanted)) {
        return sendError(res, 401, 'UNAUTHENTICATED', 'The eval admin key is wrong.');
      }
      const token = /^Bearer (\S+)$/.exec(req.get('authorization') ?? '')?.[1] ?? '';
      const userId = await authenticateMcpToken(db, token, config.TOKEN_PEPPER);
      const state = userId ? await evalState(db, { userId }, clock) : null;
      if (!state) return sendError(res, 404, 'NOT_FOUND', 'There is no such eval user.');
      res.json(state);
    });
  }

  return router;
}
