/**
 * Every read and write of carts, orders and confirmations. Each takes the caller's `ctx` and
 * filters by it, so another user's id behaves exactly like one that does not exist. Services use
 * these rather than querying the tables themselves.
 */
import type { OrderStatus } from '@twiggy/shared';
import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { cartItems, carts, confirmations, orderEvents, orders } from '../db/schema.js';
import { DomainError } from './errors.js';

export interface Ctx {
  userId: string;
}

const CANCELLABLE: OrderStatus[] = ['PLACED', 'ACCEPTED'];

export async function getCart(db: Db, { userId }: Ctx) {
  const [cart] = await db.select().from(carts).where(eq(carts.userId, userId));
  if (!cart) return null;
  const items = await db
    .select({ dishId: cartItems.dishId, qty: cartItems.qty })
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id))
    .orderBy(cartItems.dishId);
  return { restaurantId: cart.restaurantId, version: cart.version, items };
}

/** Taking dishes out needs no rule check. Without `dishId`, empties the cart. */
export async function removeFromCart(db: Db, { userId }: Ctx, dishId?: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [cart] = await tx
      .select({ id: carts.id })
      .from(carts)
      .where(eq(carts.userId, userId))
      .for('update');
    if (!cart) return false;
    const removed = await tx
      .delete(cartItems)
      .where(
        and(
          eq(cartItems.cartId, cart.id),
          dishId === undefined ? undefined : eq(cartItems.dishId, dishId),
        ),
      )
      .returning({ dishId: cartItems.dishId });
    if (removed.length === 0) return false;
    const left = await tx.$count(cartItems, eq(cartItems.cartId, cart.id));
    await tx
      .update(carts)
      .set({
        version: sql`${carts.version} + 1`,
        updatedAt: sql`now()`,
        ...(left === 0 ? { restaurantId: null } : {}),
      })
      .where(eq(carts.id, cart.id));
    return true;
  });
}

export function listOrders(db: Db, { userId }: Ctx, limit = 10) {
  return db
    .select()
    .from(orders)
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.placedAt))
    .limit(limit);
}

export async function getOrder(db: Db, { userId }: Ctx, orderId: string) {
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId)));
  return order ?? null;
}

/** Only an order not yet being prepared can be cancelled. */
export async function cancelOrder(db: Db, ctx: Ctx, orderId: string, reason = ''): Promise<void> {
  const cancelled = await db.transaction(async (tx) => {
    const rows = await tx
      .update(orders)
      .set({ status: 'CANCELLED', cancelledAt: sql`now()`, cancelReason: reason })
      .where(
        and(
          eq(orders.id, orderId),
          eq(orders.userId, ctx.userId),
          inArray(orders.status, CANCELLABLE),
        ),
      )
      .returning({ id: orders.id });
    if (rows.length > 0) {
      await tx.insert(orderEvents).values({ orderId, status: 'CANCELLED' });
    }
    return rows.length > 0;
  });
  if (cancelled) return;

  const order = await getOrder(db, ctx, orderId);
  if (!order) throw new DomainError('ORDER_NOT_FOUND', 'There is no such order.');
  throw new DomainError(
    'CANCEL_NOT_ALLOWED',
    `An order that is ${order.status} cannot be cancelled.`,
    {
      hint: 'Only orders that are PLACED or ACCEPTED can be cancelled.',
      details: { status: order.status },
    },
  );
}

export async function getConfirmation(db: Db, { userId }: Ctx, id: string) {
  const [row] = await db
    .select()
    .from(confirmations)
    .where(and(eq(confirmations.id, id), eq(confirmations.userId, userId)));
  return row ?? null;
}

/**
 * Uses a confirmation up, once, if it is this user's and still valid. Expiry is judged by the
 * database's real time, never by the business clock.
 */
export async function consumeConfirmation(db: Pick<Db, 'update'>, { userId }: Ctx, id: string) {
  const [row] = await db
    .update(confirmations)
    .set({ usedAt: sql`now()` })
    .where(
      and(
        eq(confirmations.id, id),
        eq(confirmations.userId, userId),
        isNull(confirmations.usedAt),
        gt(confirmations.expiresAt, sql`now()`),
      ),
    )
    .returning();
  return row ?? null;
}
