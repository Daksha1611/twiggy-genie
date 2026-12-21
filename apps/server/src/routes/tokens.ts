/** A user's own MCP tokens. */
import { createTokenSchema } from '@twiggy/shared';
import { Router, type RequestHandler } from 'express';
import { createMcpToken, listMcpTokens, revokeMcpToken } from '../auth/mcpTokens.js';
import { ctxOf } from '../auth/middleware.js';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { getProfile } from '../domain/profile.service.js';
import { HttpError } from '../http/errors.js';

export function tokenRoutes(db: Db, config: Config, signedIn: RequestHandler): Router {
  const router = Router();
  router.use(signedIn);

  router.get('/', async (_req, res) => {
    const tokens = await listMcpTokens(db, ctxOf(res));
    res.json({
      tokens: tokens.map((t) => ({
        id: t.id,
        label: t.label,
        created_at: t.createdAt,
        last_used_at: t.lastUsedAt,
        revoked_at: t.revokedAt,
      })),
    });
  });

  router.post('/', async (req, res) => {
    const { label } = createTokenSchema.parse(req.body ?? {});
    // The server enforces diet and allergies from the profile, so there must be one.
    if (!(await getProfile(db, ctxOf(res)))) {
      throw new HttpError(409, 'PROFILE_REQUIRED', 'Save your profile before creating a token.');
    }
    const created = await createMcpToken(db, ctxOf(res), label, config.TOKEN_PEPPER);
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({
      id: created.id,
      label: created.label,
      token: created.token,
      created_at: created.createdAt,
    });
  });

  router.delete('/:id', async (req, res) => {
    if (!(await revokeMcpToken(db, ctxOf(res), req.params.id))) {
      throw new HttpError(404, 'NOT_FOUND', 'There is no such token.');
    }
    res.status(204).end();
  });

  return router;
}
