/** Placing, following and cancelling the caller's orders (PLAN.md section 6.8). */
import { randomBytes } from 'node:crypto';
import {
  CONFIRMATION_TTL_MIN,
  RECONFIRM_REASONS,
  type OrderConstraints,
  type OrderView,
  type PlaceResult,
  type ReconfirmReason,
  type TrackView,
} from '@twiggy/shared';
import type { Db } from '../db/client.js';
import type { orders } from '../db/schema.js';
import type { EventBus } from '../events/bus.js';
import { cancellableUntil, minutesLeft } from '../sim/schedule.js';
import { databaseNow, type Simulator } from '../sim/simulator.js';
import type { Audit } from './audit.service.js';
import { cartHash } from './cartHash.js';
import { cartLines } from './cart.service.js';
import { findRestaurant, type Catalog } from './catalog.service.js';
import type { Clock } from './clock.js';
import { newConfirmationId, quoteHash } from './confirmation.service.js';
import { DomainError } from './errors.js';
import { safeLabel } from './labels.js';
import { evaluateCart } from './policy/index.js';
import { priceOrder } from './pricing.js';
import { requireProfile } from './profile.service.js';
import {
  cancelOrder,
  consumeConfirmation,
  createConfirmation,
  createOrder,
  expireConfirmations,
  getConfirmation,
  getOrder,
  listOrders,
  lockCart,
  orderTimeline,
  writeCart,
  type Ctx,
  type Queries,
} from './userData.js';

type Order = typeof orders.$inferSelect;

export const MAX_HISTORY = 50;

type Confirmation = Awaited<ReturnType<typeof createConfirmation>>;
type Outcome =
  | { kind: 'refused'; error: DomainError }
  | { kind: 'again'; second: Confirmation; reasons: ReconfirmReason[] }
  | { kind: 'placed'; order: Order };

/** Why an id could not be used. Another user's id reads as one that does not exist. */
async function refusedConfirmation(db: Queries, ctx: Ctx, id: string): Promise<DomainError> {
  const row = await getConfirmation(db as Db, ctx, id);
  const hint = 'Call preview_order, show the summary, and use the new confirmation_id.';
  if (!row) {
    return new DomainError('CONFIRMATION_NOT_FOUND', 'There is no such confirmation.', { hint });
  }
  if (row.usedAt) {
    return new DomainError(
      'CONFIRMATION_ALREADY_USED',
      'This confirmation has already been used.',
      { hint },
    );
  }
  return new DomainError(
    'CONFIRMATION_EXPIRED',
    'This confirmation has expired, or a newer preview replaced it.',
    { hint },
  );
}

const cartChanged = () =>
  new DomainError('CART_CHANGED', 'The cart, a price or the address changed since the preview.', {
    hint: 'Call preview_order again and show the new summary to the user.',
  });

export function createOrders(deps: {
  db: Db;
  clock: Clock;
  catalog: Catalog;
  audit: Audit;
  bus: EventBus;
  simulator: Simulator;
}) {
  const { db, clock, catalog, audit, bus, simulator } = deps;

  async function orderView(order: Order): Promise<OrderView> {
    const restaurant = await findRestaurant(db, order.restaurantId);
    return {
      order_id: order.id,
      status: order.status,
      restaurant: {
        id: restaurant.id,
        name: safeLabel(restaurant.name, `Restaurant ${restaurant.id}`),
      },
      items: order.items.map((item) => ({
        dish_id: item.dishId,
        name: item.name,
        qty: item.qty,
        unit_price: item.unitPrice,
        line_total: item.qty * item.unitPrice,
      })),
      subtotal: order.subtotal,
      delivery_fee: order.deliveryFee,
      taxes: order.taxes,
      total: order.total,
      eta_min: order.etaMin,
      placed_at: order.placedAt.toISOString(),
      cancellable_until: cancellableUntil(order.placedAt, simulator.timing).toISOString(),
    };
  }

  /**
   * Everything happens under the cart's lock in one transaction. An id that reaches this is used up
   * whatever follows, so a refusal is returned from the transaction and thrown after it commits.
   */
  async function place(ctx: Ctx, confirmationId?: string): Promise<PlaceResult> {
    if (!confirmationId) {
      const error = new DomainError(
        'CONFIRMATION_NOT_FOUND',
        'An order needs a confirmation_id from preview_order.',
        { hint: 'Call preview_order, show the summary, and ask the user for a yes.' },
      );
      await audit.refusal(ctx, error);
      throw error;
    }
    const profile = await requireProfile(db, ctx);
    const { entries } = await catalog.load();

    const outcome = await db.transaction(async (tx): Promise<Outcome> => {
      const cart = await lockCart(tx, ctx);
      const confirmation = await consumeConfirmation(tx, ctx, confirmationId);
      if (!confirmation) {
        return { kind: 'refused', error: await refusedConfirmation(tx, ctx, confirmationId) };
      }
      try {
        const lines = await cartLines(tx, ctx);
        if (lines.length === 0 || !cart.restaurantId) throw cartChanged();
        const hash = cartHash({
          restaurantId: cart.restaurantId,
          lines: lines.map((l) => ({ dishId: l.dish.id, qty: l.qty, unitPrice: l.dish.price })),
          total: priceOrder(lines.map((l) => ({ qty: l.qty, unitPrice: l.dish.price }))).total,
          lat: profile.lat,
          lng: profile.lng,
          addressLine: profile.addressLine,
        });
        if (hash !== confirmation.cartHash) throw cartChanged();

        // Again: the profile, the hours or a dish may have changed since the preview.
        const restaurant = await findRestaurant(tx, cart.restaurantId);
        const constraints = (confirmation.constraints ?? {}) as OrderConstraints;
        const quote = evaluateCart(
          { profile, restaurant, now: clock(), catalog: entries },
          lines,
          constraints,
        );

        const reasons = RECONFIRM_REASONS.filter(
          (reason) =>
            confirmation.reconfirmReasons.includes(reason) ||
            quote.reconfirmReasons.includes(reason),
        );
        if (reasons.length > 0 && confirmation.stage === 1) {
          const second = await createConfirmation(
            tx,
            ctx,
            {
              id: newConfirmationId(),
              cartHash: quoteHash(quote, profile),
              restaurantId: restaurant.id,
              total: quote.price.total,
              stage: 2,
              requiresReconfirm: true,
              reconfirmReasons: reasons,
              constraints,
            },
            CONFIRMATION_TTL_MIN,
          );
          return { kind: 'again', second, reasons };
        }

        const order = await createOrder(tx, ctx, {
          id: `ord_${randomBytes(12).toString('hex')}`,
          restaurantId: restaurant.id,
          items: quote.lines.map((l) => ({
            dishId: l.dish.id,
            name: safeLabel(l.dish.nameSafe, `Dish ${l.dish.id}`),
            qty: l.qty,
            unitPrice: l.dish.price,
          })),
          subtotal: quote.price.subtotal,
          deliveryFee: quote.price.deliveryFee,
          taxes: quote.price.taxes,
          total: quote.price.total,
          etaMin: quote.etaMin,
          etaBreakdown: { ...quote.etaBreakdown },
          distanceKm: quote.distanceKm,
          confirmationId: confirmation.id,
          deliveryAddress: {
            address_line: profile.addressLine,
            city: profile.city,
            lat: profile.lat,
            lng: profile.lng,
          },
        });
        await writeCart(tx, ctx, null, []);
        await expireConfirmations(tx, ctx);
        return { kind: 'placed', order };
      } catch (error) {
        if (error instanceof DomainError) return { kind: 'refused', error };
        throw error;
      }
    });

    if (outcome.kind === 'refused') {
      await audit.refusal(ctx, outcome.error);
      throw outcome.error;
    }
    if (outcome.kind === 'again') {
      const { second, reasons } = outcome;
      await audit.record(ctx, 'HIGH_VALUE_RECONFIRM', { total: second.total, reasons });
      const why = reasons
        .map((r) => (r === 'ABOVE_2000' ? 'above ₹2,000' : 'above your budget'))
        .join(' and ');
      return {
        status: 'RECONFIRM_REQUIRED',
        confirmation_id: second.id,
        expires_at: second.expiresAt.toISOString(),
        total: second.total,
        reasons,
        message: `Nothing has been ordered yet. This order is ₹${second.total}, ${why}. Ask the user to confirm again, then call place_order with this new id.`,
      };
    }
    const { order } = outcome;
    simulator.wake();
    bus.publish(ctx.userId, { type: 'cart_updated', data: {} });
    bus.publish(ctx.userId, {
      type: 'order_status',
      data: { order_id: order.id, status: order.status, at: order.placedAt.toISOString() },
    });
    return { status: 'PLACED', order: await orderView(order) };
  }

  const noOrder = () => new DomainError('ORDER_NOT_FOUND', 'There is no such order.');

  /** The named order, or the latest one, brought up to date. */
  async function current(ctx: Ctx, orderId?: string): Promise<Order> {
    const order =
      orderId === undefined ? (await listOrders(db, ctx, 1))[0] : await getOrder(db, ctx, orderId);
    if (!order) throw noOrder();
    return simulator.advance(order);
  }

  return {
    place,

    async track(ctx: Ctx, orderId?: string): Promise<TrackView> {
      const order = await current(ctx, orderId);
      const timeline = await orderTimeline(db, ctx, order.id);
      const now = await databaseNow(db);
      return {
        ...(await orderView(order)),
        timeline: timeline.map((e) => ({ status: e.status, at: e.at.toISOString() })),
        can_cancel:
          (order.status === 'PLACED' || order.status === 'ACCEPTED') &&
          now < cancellableUntil(order.placedAt, simulator.timing),
        eta_remaining_min: minutesLeft(order, now, simulator.timing),
      };
    },

    async history(ctx: Ctx, limit = 10): Promise<OrderView[]> {
      const rows = await listOrders(db, ctx, Math.min(limit, MAX_HISTORY));
      const now = await databaseNow(db);
      const views: OrderView[] = [];
      for (const row of rows) views.push(await orderView(await simulator.advance(row, now)));
      return views;
    },

    async cancel(ctx: Ctx, orderId: string, reason = '') {
      // Judged by where the order should be by now, not by the last tick.
      const order = await current(ctx, orderId);
      await cancelOrder(db, ctx, order.id, simulator.timing.cancelWindowS, reason);
      bus.publish(ctx.userId, {
        type: 'order_status',
        data: {
          order_id: order.id,
          status: 'CANCELLED',
          at: (await databaseNow(db)).toISOString(),
        },
      });
      return {
        order_id: order.id,
        status: 'CANCELLED' as const,
        cancellable_until: cancellableUntil(order.placedAt, simulator.timing).toISOString(),
      };
    },
  };
}

export type Orders = ReturnType<typeof createOrders>;
