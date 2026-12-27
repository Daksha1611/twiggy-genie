/**
 * Every read and write of carts, orders and confirmations. Each takes the caller's `ctx` and
 * filters by it, so another user's id behaves exactly like one that does not exist. Services use
 * these rather than querying the tables themselves.
 */
import type { AuditSource, OrderStatus } from '@twiggy/shared';
import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { cartItems, carts, confirmations, orderEvents, orders } from '../db/schema.js';
import { DomainError } from './errors.js';

export interface Ctx {
  userId: string;
  /** Who is calling, for the audit log. */
  source?: AuditSource;
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
/** A connection or a transaction. */
export type Queries = Db | Tx;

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

/**
 * Only an order not yet being prepared can be cancelled. The cancel window is checked here too, on
 * the database's clock, so an order cannot slip through between being brought up to date and this.
 */
export async function cancelOrder(
  db: Db,
  ctx: Ctx,
  orderId: string,
  cancelWindowS: number,
  reason = '',
): Promise<void> {
  const cancelled = await db.transaction(async (tx) => {
    const rows = await tx
      .update(orders)
      .set({ status: 'CANCELLED', cancelledAt: sql`now()`, cancelReason: reason })
      .where(
        and(
          eq(orders.id, orderId),
          eq(orders.userId, ctx.userId),
          inArray(orders.status, CANCELLABLE),
          gt(orders.placedAt, sql`now() - make_interval(secs => ${cancelWindowS})`),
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
  // Still marked PLACED or ACCEPTED but refused: the window closed, so cooking is due.
  const status = CANCELLABLE.includes(order.status) ? 'PREPARING' : order.status;
  const until = new Date(order.placedAt.getTime() + cancelWindowS * 1000).toISOString();
  throw new DomainError(
    'CANCEL_NOT_ALLOWED',
    status === 'CANCELLED'
      ? 'This order is already cancelled.'
      : `This order is ${status} and can no longer be cancelled. The cancel window closed at ${until}.`,
    {
      hint: 'Only orders that are PLACED or ACCEPTED can be cancelled. Tell the user the current status.',
      details: { status, cancellable_until: until },
    },
  );
}

export function listConfirmations(db: Db, { userId }: Ctx) {
  return db
    .select()
    .from(confirmations)
    .where(eq(confirmations.userId, userId))
    .orderBy(confirmations.createdAt);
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

/**
 * The caller's cart row, made if need be and locked until the transaction ends. Every change of a
 * cart, and every preview and order, takes this lock first, so they cannot interleave.
 */
export async function lockCart(tx: Tx, { userId }: Ctx) {
  await tx.insert(carts).values({ userId }).onConflictDoNothing({ target: carts.userId });
  const [cart] = await tx.select().from(carts).where(eq(carts.userId, userId)).for('update');
  return cart!;
}

export function cartItemsOf(db: Queries, { userId }: Ctx) {
  return db
    .select({ dishId: cartItems.dishId, qty: cartItems.qty })
    .from(cartItems)
    .innerJoin(carts, eq(cartItems.cartId, carts.id))
    .where(eq(carts.userId, userId))
    .orderBy(cartItems.dishId);
}

/** Replaces what the caller's cart holds. Take the lock with `lockCart` first. */
export async function writeCart(
  tx: Tx,
  { userId }: Ctx,
  restaurantId: string | null,
  items: readonly { dishId: string; qty: number }[],
): Promise<void> {
  const [cart] = await tx
    .update(carts)
    .set({
      restaurantId: items.length ? restaurantId : null,
      version: sql`${carts.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(eq(carts.userId, userId))
    .returning({ id: carts.id });
  await tx.delete(cartItems).where(eq(cartItems.cartId, cart!.id));
  if (items.length) {
    await tx.insert(cartItems).values(items.map((item) => ({ cartId: cart!.id, ...item })));
  }
}

/** Ends every unused confirmation of the caller, so only the newest preview can be acted on. */
export async function expireConfirmations(tx: Queries, { userId }: Ctx): Promise<void> {
  await tx
    .update(confirmations)
    .set({ expiresAt: sql`to_timestamp(0)` })
    .where(and(eq(confirmations.userId, userId), isNull(confirmations.usedAt)));
}

export async function createConfirmation(
  tx: Queries,
  { userId }: Ctx,
  values: Omit<typeof confirmations.$inferInsert, 'userId' | 'expiresAt' | 'usedAt'>,
  minutes: number,
) {
  const [row] = await tx
    .insert(confirmations)
    .values({ ...values, userId, expiresAt: sql`now() + make_interval(mins => ${minutes})` })
    .returning();
  return row!;
}

export async function createOrder(
  tx: Queries,
  { userId }: Ctx,
  values: Omit<typeof orders.$inferInsert, 'userId' | 'status'>,
) {
  const [order] = await tx
    .insert(orders)
    .values({ ...values, userId, status: 'PLACED' })
    .returning();
  await tx
    .insert(orderEvents)
    .values({ orderId: order!.id, status: 'PLACED', at: order!.placedAt });
  return order!;
}

export function orderTimeline(db: Queries, { userId }: Ctx, orderId: string) {
  return db
    .select({ status: orderEvents.status, at: orderEvents.at })
    .from(orderEvents)
    .innerJoin(orders, eq(orderEvents.orderId, orders.id))
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
    .orderBy(orderEvents.id);
}

/**
 * Moves an order on by one step, only if it is still where the caller last saw it, so a restart,
 * a second worker or a cancellation cannot make it happen twice.
 */
export async function moveOrder(
  db: Db,
  { userId }: Ctx,
  orderId: string,
  step: { from: OrderStatus; to: OrderStatus; at: Date },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const moved = await tx
      .update(orders)
      .set({ status: step.to, ...(step.to === 'DELIVERED' ? { deliveredAt: step.at } : {}) })
      .where(and(eq(orders.id, orderId), eq(orders.userId, userId), eq(orders.status, step.from)))
      .returning({ id: orders.id });
    if (moved.length === 0) return false;
    await tx.insert(orderEvents).values({ orderId, status: step.to, at: step.at });
    return true;
  });
}

/** For the simulator, which serves every user: the orders still on their way. */
export function ordersInProgress(db: Queries) {
  return db
    .select()
    .from(orders)
    .where(inArray(orders.status, ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY']))
    .orderBy(orders.placedAt);
}
