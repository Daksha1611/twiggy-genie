/** `POST /api/eval/token`: the exact contract the judges' tests use. */
import { evalTokenSchema } from '@twiggy/shared';
import { Router } from 'express';
import { createEvalUser } from '../auth/accounts.js';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { profileValues } from '../domain/profile.service.js';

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

  return router;
}
