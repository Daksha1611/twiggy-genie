/** Group orders over REST, for signed-in users. Handlers only read input and call a service. */
import { createGroupSchema, groupItemSchema, placeOrderSchema } from '@twiggy/shared';
import { Router, type RequestHandler } from 'express';
import { ctxOf } from '../auth/middleware.js';
import type { Services } from '../domain/services.js';

export function groupRoutes({ groups }: Services, signedIn: RequestHandler): Router {
  const router = Router();

  router.post('/group', signedIn, async (req, res) => {
    const { restaurant_id } = createGroupSchema.parse(req.body);
    res.status(201).json(await groups.create(ctxOf(res), restaurant_id));
  });

  router.get('/group/:code', signedIn, async (req, res) => {
    res.json(await groups.view(ctxOf(res), String(req.params.code)));
  });

  router.put('/group/:code/items/:dishId', signedIn, async (req, res) => {
    const { quantity } = groupItemSchema.parse(req.body);
    res.json(
      await groups.setItem(
        ctxOf(res),
        String(req.params.code),
        String(req.params.dishId),
        quantity,
      ),
    );
  });

  router.post('/group/:code/preview', signedIn, async (req, res) => {
    res.json(await groups.preview(ctxOf(res), String(req.params.code)));
  });

  router.post('/group/:code/place', signedIn, async (req, res) => {
    const { confirmation_id } = placeOrderSchema.parse(req.body ?? {});
    const result = await groups.place(ctxOf(res), String(req.params.code), confirmation_id);
    res.status(result.status === 'PLACED' ? 201 : 200).json(result);
  });

  return router;
}
