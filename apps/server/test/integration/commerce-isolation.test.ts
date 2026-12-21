/** Over REST, user A can never read, change, preview, place, track or cancel what is user B's. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cartItems, carts, confirmations, orders } from '../../src/db/schema.js';
import {
  add,
  commerce,
  daytime,
  openStream,
  order,
  pick,
  place,
  preview,
  signedIn,
  until,
  type Commerce,
  type Pick,
  type User,
} from '../helpers/commerce.js';
import { TEST_URL } from '../helpers/database.js';

describe.skipIf(!TEST_URL)('per-user isolation over REST', () => {
  let world: Commerce;
  let mine: Pick;
  let theirs: Pick;
  let alice: User;
  let bob: User;
  let bobsOrder: string;
  let bobsConfirmation: string;

  const profile = { diet: 'nonveg', allergens: [], city: 'Pune' };

  beforeAll(async () => {
    // Slow enough that nothing moves while the tests run.
    world = await commerce('rest_isolation', 0.001);
    theirs = pick(world.entries, 'Pune', daytime);
    mine = pick(world.entries, 'Pune', (d, r) => daytime(d, r) && r.id !== theirs.restaurant.id);
    alice = await signedIn(world, profile);
    bob = await signedIn(world, profile);
    bobsOrder = (await order(bob, theirs.dish.id)).order_id;
    await add(bob, theirs.dish.id, 2).expect(200);
    bobsConfirmation = (await preview(bob).expect(200)).body.confirmation_id;
  }, 60_000);
  afterAll(async () => {
    await world?.close();
  });

  /** Everything of Bob's, as stored. */
  const bobs = async () => ({
    cart: await world.db.select().from(carts).where(eq(carts.userId, bob.id)),
    items: await world.db
      .select({ dishId: cartItems.dishId, qty: cartItems.qty })
      .from(cartItems)
      .innerJoin(carts, eq(cartItems.cartId, carts.id))
      .where(eq(carts.userId, bob.id)),
    confirmations: await world.db
      .select()
      .from(confirmations)
      .where(eq(confirmations.userId, bob.id))
      .orderBy(confirmations.id),
    orders: await world.db.select().from(orders).where(eq(orders.userId, bob.id)),
  });

  /** Runs what Alice tries, and checks nothing of Bob's moved. */
  async function untouched(attempt: () => Promise<void>) {
    const before = await bobs();
    await attempt();
    expect(await bobs()).toEqual(before);
  }

  it('cannot read the cart', () =>
    untouched(async () => {
      const cart = await alice.agent.get('/api/cart').expect(200);
      expect(cart.body).toMatchObject({ items: [], restaurant: null, total: 0 });
    }));

  it('cannot change the cart', () =>
    untouched(async () => {
      const path = `/api/cart/items/${theirs.dish.id}`;
      await alice.agent.patch(path).send({ quantity: 9 }).expect(404);
      await alice.agent.patch(path).send({ quantity: 0 }).expect(404);
      await alice.agent.delete(path).expect(404);
      await alice.agent.delete('/api/cart').expect(200);
      await add(alice, mine.dish.id, 1, true).expect(200);
      await alice.agent.delete('/api/cart').expect(200);
      // Naming someone else is refused outright.
      await alice.agent
        .post('/api/cart/items')
        .send({ dish_id: mine.dish.id, user_id: bob.id })
        .expect(400);
    }));

  it('cannot preview the cart', () =>
    untouched(async () => {
      expect((await preview(alice).expect(400)).body.error.code).toBe('CART_EMPTY');
      await alice.agent.post('/api/orders/preview').send({ user_id: bob.id }).expect(400);
    }));

  it('cannot place with the other’s confirmation, even holding the same dishes', () =>
    untouched(async () => {
      const empty = await place(alice, bobsConfirmation).expect(404);
      expect(empty.body.error.code).toBe('CONFIRMATION_NOT_FOUND');
      await add(alice, theirs.dish.id, 2).expect(200);
      const same = await place(alice, bobsConfirmation).expect(404);
      expect(same.body.error.code).toBe('CONFIRMATION_NOT_FOUND');
      expect((await alice.agent.get('/api/orders')).body.orders).toEqual([]);
      await alice.agent.delete('/api/cart').expect(200);
    }));

  it('cannot read or track the order', () =>
    untouched(async () => {
      expect((await alice.agent.get('/api/orders').expect(200)).body.orders).toEqual([]);
      await alice.agent.get('/api/orders/latest').expect(404);
      const res = await alice.agent.get(`/api/orders/${bobsOrder}`).expect(404);
      expect(res.body.error.code).toBe('ORDER_NOT_FOUND');
    }));

  it('cannot cancel the order', () =>
    untouched(async () => {
      const res = await alice.agent.post(`/api/orders/${bobsOrder}/cancel`).send({}).expect(404);
      expect(res.body.error.code).toBe('ORDER_NOT_FOUND');
    }));

  it('hears nothing of the other on the event stream', async () => {
    const base = await world.baseUrl();
    const [hers, his] = await Promise.all([
      openStream(base, alice.cookie),
      openStream(base, bob.cookie),
    ]);
    await bob.agent.post(`/api/orders/${bobsOrder}/cancel`).send({}).expect(200);
    await until(() => his.statuses().includes('CANCELLED'), 5000);
    expect(hers.events).toEqual([]);
    await Promise.all([hers.close(), his.close()]);
  });

  it('still lets the owner use what is theirs', async () => {
    await place(bob, bobsConfirmation).expect(201);
  });
});
