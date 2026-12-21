/** One user can never read, change or cancel another's cart, orders or confirmations. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/client.js';
import {
  cartItems,
  carts,
  confirmations,
  orderEvents,
  orders,
  users,
} from '../../src/db/schema.js';
import {
  cancelOrder,
  consumeConfirmation,
  getCart,
  getConfirmation,
  getOrder,
  listOrders,
  removeFromCart,
  type Ctx,
} from '../../src/domain/userData.js';
import { loadDataset } from '../../src/seed/adapter.js';
import { seedDatabase } from '../../src/seed/seed.js';
import { TEST_URL, testDatabase } from '../helpers/database.js';

describe.skipIf(!TEST_URL)('per-user isolation', () => {
  let db: Db;
  let close: () => Promise<void>;
  let alice: Ctx;
  let bob: Ctx;

  beforeAll(async () => {
    ({ db, close } = await testDatabase('isolation'));
    const all = await loadDataset();
    await seedDatabase(db, {
      restaurants: all.restaurants.slice(0, 1),
      dishes: all.dishes.filter((d) => d.restaurantId === 'R001'),
    });
  }, 60_000);
  afterAll(async () => {
    await close?.();
  });

  const newUser = async (): Promise<Ctx> => {
    const [row] = await db
      .insert(users)
      .values({ email: `${crypto.randomUUID()}@example.test` })
      .returning({ userId: users.id });
    return row!;
  };

  const confirmation = async (ctx: Ctx, id: string, minutes = 5) => {
    await db.insert(confirmations).values({
      id,
      userId: ctx.userId,
      cartHash: 'hash',
      restaurantId: 'R001',
      total: 200,
      stage: 1,
      requiresReconfirm: false,
      expiresAt: new Date(Date.now() + minutes * 60_000),
    });
  };

  const order = async (ctx: Ctx, id: string, status: 'PLACED' | 'DELIVERED' = 'PLACED') => {
    await confirmation(ctx, `cnf_for_${id}`);
    await db.insert(orders).values({
      id,
      userId: ctx.userId,
      restaurantId: 'R001',
      status,
      items: [{ dishId: 'D0001', name: 'Dish', qty: 1, unitPrice: 200 }],
      subtotal: 200,
      deliveryFee: 0,
      taxes: 0,
      total: 200,
      etaMin: 30,
      etaBreakdown: {},
      distanceKm: 1,
      confirmationId: `cnf_for_${id}`,
      deliveryAddress: {},
    });
  };

  let suffix = 0;
  let bobsOrder: string;
  let bobsConfirmation: string;

  beforeEach(async () => {
    [alice, bob] = [await newUser(), await newUser()];
    suffix += 1;
    bobsOrder = `ord_bob_${suffix}`;
    bobsConfirmation = `cnf_bob_${suffix}`;
    const [cart] = await db
      .insert(carts)
      .values({ userId: bob.userId, restaurantId: 'R001' })
      .returning({ id: carts.id });
    await db.insert(cartItems).values({ cartId: cart!.id, dishId: 'D0001', qty: 2 });
    await order(bob, bobsOrder);
    await confirmation(bob, bobsConfirmation);
  });

  const bobsCart = { restaurantId: 'R001', version: 0, items: [{ dishId: 'D0001', qty: 2 }] };

  it("cannot read or change another user's cart", async () => {
    expect(await getCart(db, alice)).toBeNull();
    expect(await removeFromCart(db, alice, 'D0001')).toBe(false);
    expect(await removeFromCart(db, alice)).toBe(false);
    expect(await getCart(db, bob)).toEqual(bobsCart);
  });

  it('keeps two carts apart when both exist', async () => {
    const [cart] = await db
      .insert(carts)
      .values({ userId: alice.userId, restaurantId: 'R001' })
      .returning({ id: carts.id });
    await db.insert(cartItems).values({ cartId: cart!.id, dishId: 'D0002', qty: 1 });

    expect((await getCart(db, alice))?.items).toEqual([{ dishId: 'D0002', qty: 1 }]);
    expect(await removeFromCart(db, alice, 'D0001')).toBe(false);
    expect(await removeFromCart(db, alice)).toBe(true);
    expect(await getCart(db, alice)).toEqual({ restaurantId: null, version: 1, items: [] });
    expect(await getCart(db, bob)).toEqual(bobsCart);
  });

  it("cannot read or cancel another user's order", async () => {
    expect(await getOrder(db, alice, bobsOrder)).toBeNull();
    expect(await listOrders(db, alice)).toEqual([]);
    await expect(cancelOrder(db, alice, bobsOrder, 120)).rejects.toMatchObject({
      code: 'ORDER_NOT_FOUND',
    });

    expect((await getOrder(db, bob, bobsOrder))?.status).toBe('PLACED');
    expect((await listOrders(db, bob)).map((o) => o.id)).toEqual([bobsOrder]);
    expect(await db.$count(orderEvents, eq(orderEvents.orderId, bobsOrder))).toBe(0);
  });

  it("cannot read or use another user's confirmation", async () => {
    expect(await getConfirmation(db, alice, bobsConfirmation)).toBeNull();
    expect(await consumeConfirmation(db, alice, bobsConfirmation)).toBeNull();

    expect((await getConfirmation(db, bob, bobsConfirmation))?.usedAt).toBeNull();
    expect((await consumeConfirmation(db, bob, bobsConfirmation))?.usedAt).toBeInstanceOf(Date);
    expect(await consumeConfirmation(db, bob, bobsConfirmation)).toBeNull();
  });

  it('cannot use an expired confirmation, even your own', async () => {
    await confirmation(bob, `cnf_old_${suffix}`, -1);

    expect(await consumeConfirmation(db, bob, `cnf_old_${suffix}`)).toBeNull();
  });

  it('cancels your own order once, and only before it is being prepared', async () => {
    await cancelOrder(db, bob, bobsOrder, 120, 'changed my mind');
    expect(await getOrder(db, bob, bobsOrder)).toMatchObject({
      status: 'CANCELLED',
      cancelReason: 'changed my mind',
      cancelledAt: expect.any(Date),
    });
    await expect(cancelOrder(db, bob, bobsOrder, 120)).rejects.toMatchObject({
      code: 'CANCEL_NOT_ALLOWED',
    });

    await order(bob, `ord_done_${suffix}`, 'DELIVERED');
    await expect(cancelOrder(db, bob, `ord_done_${suffix}`, 120)).rejects.toMatchObject({
      code: 'CANCEL_NOT_ALLOWED',
    });
  });
});
