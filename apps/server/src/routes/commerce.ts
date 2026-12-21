/** Search, menus, cart and orders over REST. Handlers only read input and call a service. */
import {
  addToCartSchema,
  cancelOrderSchema,
  menuParamsSchema,
  placeOrderSchema,
  previewSchema,
  searchParamsSchema,
  updateCartItemSchema,
} from '@twiggy/shared';
import { Router, type RequestHandler } from 'express';
import { ctxOf } from '../auth/middleware.js';
import type { Services } from '../domain/services.js';

export function commerceRoutes(services: Services, signedIn: RequestHandler): Router {
  const { catalog, carts, preview, orders } = services;
  const router = Router();

  router.get('/restaurants', signedIn, async (req, res) => {
    res.json(await catalog.search(ctxOf(res), searchParamsSchema.parse(req.query)));
  });

  router.get('/restaurants/:id/menu', signedIn, async (req, res) => {
    const { include_unsafe } = menuParamsSchema.parse(req.query);
    res.json(await catalog.menu(ctxOf(res), String(req.params.id), include_unsafe));
  });

  router.get('/cart', signedIn, async (_req, res) => {
    res.json(await carts.view(ctxOf(res)));
  });

  router.post('/cart/items', signedIn, async (req, res) => {
    const body = addToCartSchema.parse(req.body);
    res.json(
      await carts.change(ctxOf(res), {
        dishId: body.dish_id,
        qty: body.quantity,
        mode: 'add',
        replaceCart: body.replace_cart,
      }),
    );
  });

  router.patch('/cart/items/:dishId', signedIn, async (req, res) => {
    const { quantity } = updateCartItemSchema.parse(req.body);
    res.json(
      await carts.change(ctxOf(res), {
        dishId: String(req.params.dishId),
        qty: quantity,
        mode: 'set',
      }),
    );
  });

  router.delete('/cart/items/:dishId', signedIn, async (req, res) => {
    res.json(await carts.remove(ctxOf(res), String(req.params.dishId)));
  });

  router.delete('/cart', signedIn, async (_req, res) => {
    res.json(await carts.remove(ctxOf(res)));
  });

  router.post('/orders/preview', signedIn, async (req, res) => {
    const { constraints } = previewSchema.parse(req.body ?? {});
    res.json(await preview(ctxOf(res), constraints));
  });

  router.post('/orders', signedIn, async (req, res) => {
    const { confirmation_id } = placeOrderSchema.parse(req.body ?? {});
    const result = await orders.place(ctxOf(res), confirmation_id);
    res.status(result.status === 'PLACED' ? 201 : 200).json(result);
  });

  router.get('/orders', signedIn, async (_req, res) => {
    res.json({ orders: await orders.history(ctxOf(res)) });
  });

  router.get('/orders/latest', signedIn, async (_req, res) => {
    res.json(await orders.track(ctxOf(res)));
  });

  router.get('/orders/:id', signedIn, async (req, res) => {
    res.json(await orders.track(ctxOf(res), String(req.params.id)));
  });

  router.post('/orders/:id/cancel', signedIn, async (req, res) => {
    const { reason } = cancelOrderSchema.parse(req.body ?? {});
    res.json(await orders.cancel(ctxOf(res), String(req.params.id), reason));
  });

  return router;
}
