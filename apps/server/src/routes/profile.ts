/** `/api/me` and `/api/profile`, for the signed-in user only. */
import { profileInputSchema } from '@twiggy/shared';
import { Router, type RequestHandler } from 'express';
import { findAccount } from '../auth/accounts.js';
import { ctxOf } from '../auth/middleware.js';
import type { Db } from '../db/client.js';
import { getProfile, profileValues, profileView, saveProfile } from '../domain/profile.service.js';

export function profileRoutes(db: Db, signedIn: RequestHandler): Router {
  const router = Router();

  router.get('/me', signedIn, async (_req, res) => {
    const ctx = ctxOf(res);
    const [user, profile] = await Promise.all([findAccount(db, ctx.userId), getProfile(db, ctx)]);
    res.json({ user, profile: profile && profileView(profile) });
  });

  router.put('/profile', signedIn, async (req, res) => {
    const values = profileValues(profileInputSchema.parse(req.body));
    await saveProfile(db, ctxOf(res), values);
    res.json({ profile: profileView(values) });
  });

  return router;
}
