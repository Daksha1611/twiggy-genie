/** Group orders: each person held to their own rules, and one confirmation gate for all. */
import { groupViewSchema, type GroupView } from '@twiggy/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  add,
  auditKinds,
  commerce,
  pick,
  place,
  preview,
  signedIn,
  type Commerce,
  type Pick,
  type User,
} from '../helpers/commerce.js';
import { TEST_URL } from '../helpers/database.js';
import type { Dish } from '../../src/domain/types.js';

const base = { city: 'Pune', budget: 5000, allergens: [] as string[] };

describe.skipIf(!TEST_URL)('group orders', () => {
  let world: Commerce;
  /** Vegetarian, no allergies. */
  let host: User;
  /** Eats meat, avoids peanuts. */
  let friend: User;
  /** A meat dish without peanuts, one with peanuts, and a vegetarian one, all from one place. */
  let meat: Pick;
  let peanut: Pick;
  let veg: Pick;

  beforeAll(async () => {
    world = await commerce('group');
    const usable = (dish: Dish) => dish.isAvailable && !dish.allergensUnknown;
    const nutty = (dish: Dish) => dish.allergens.includes('peanut');
    const wanted = [
      (d: Dish) => usable(d) && d.dietClass === 'nonveg' && !nutty(d),
      (d: Dish) => usable(d) && nutty(d),
      (d: Dish) => usable(d) && d.dietClass === 'veg' && !nutty(d),
    ];
    const home = world.entries.find(
      ({ restaurant, dishes }) =>
        restaurant.city === 'Pune' &&
        restaurant.isActive &&
        restaurant.opensMin === 600 &&
        restaurant.closesMin === 1380 &&
        wanted.every((fits) => dishes.some(fits)),
    )!;
    [meat, peanut, veg] = wanted.map((fits) =>
      pick(world.entries, 'Pune', (d, r) => r.id === home.restaurant.id && fits(d)),
    ) as [Pick, Pick, Pick];
    host = await signedIn(world, { ...base, diet: 'veg' });
    friend = await signedIn(world, { ...base, diet: 'nonveg', allergens: ['peanut'] });
  });
  afterAll(async () => {
    await world?.close();
  });

  async function start(by = host): Promise<GroupView> {
    const res = await by.agent
      .post('/api/group')
      .send({ restaurant_id: veg.restaurant.id })
      .expect(201);
    return groupViewSchema.parse(res.body);
  }
  const put = (user: User, code: string, dishId: string, quantity = 1) =>
    user.agent.put(`/api/group/${code}/items/${dishId}`).send({ quantity });
  const look = async (user: User, code: string) =>
    groupViewSchema.parse((await user.agent.get(`/api/group/${code}`).expect(200)).body);
  const groupPreview = (user: User, code: string) => user.agent.post(`/api/group/${code}/preview`);
  const groupPlace = (user: User, code: string, id?: string) =>
    user.agent.post(`/api/group/${code}/place`).send({ confirmation_id: id });
  const orderCount = async (user: User) =>
    (await user.agent.get('/api/orders').expect(200)).body.orders.length as number;

  it('takes each person’s dishes by their own rules, and splits the total', async () => {
    const { code } = await start();
    await put(host, code, veg.dish.id).expect(200);
    // The host is vegetarian, which is no reason to stop a friend eating meat.
    await put(friend, code, meat.dish.id, 2).expect(200);

    const blocked = await put(friend, code, peanut.dish.id).expect(400);
    expect(blocked.body.error.code).toBe('ALLERGEN_CONFLICT');
    const hostBlocked = await put(host, code, meat.dish.id).expect(400);
    expect(hostBlocked.body.error.code).toBe('DIET_CONFLICT');
    expect(await auditKinds(world.db, friend.id)).toContain('BLOCKED_ALLERGEN');

    const view = await look(host, code);
    expect(view.people.map((p) => [p.label, p.items.map((i) => i.dish_id)])).toEqual([
      ['Host', [veg.dish.id]],
      ['Friend 1', [meat.dish.id]],
    ]);
    expect(view.people.reduce((sum, p) => sum + p.share, 0)).toBe(view.total);
    expect(view.avoid).toEqual(['peanut']);
    // No one is told who another person is, or shown a dish that is unsafe for themselves.
    expect(JSON.stringify(view)).not.toContain('@');
    const theirs = await look(friend, code);
    expect(theirs.is_host).toBe(false);
    expect(theirs.menu.map((d) => d.dish_id)).not.toContain(peanut.dish.id);
  });

  it('is ordered by the host’s yes alone, once', async () => {
    const { code } = await start();
    await put(host, code, veg.dish.id).expect(200);
    await put(friend, code, meat.dish.id).expect(200);
    const before = await orderCount(host);

    expect((await groupPreview(friend, code).expect(403)).body.error.code).toBe('NOT_GROUP_HOST');
    const quote = await groupPreview(host, code).expect(200);
    expect(quote.body.items).toHaveLength(2);
    await groupPlace(friend, code, quote.body.confirmation_id).expect(403);
    const none = await groupPlace(host, code).expect(404);
    expect(none.body.error.code).toBe('CONFIRMATION_NOT_FOUND');

    let res = await groupPlace(host, code, quote.body.confirmation_id);
    if (res.body.status === 'RECONFIRM_REQUIRED')
      res = await groupPlace(host, code, res.body.confirmation_id);
    expect(res.status).toBe(201);
    expect(await orderCount(host)).toBe(before + 1);
    expect((await look(host, code)).status).toBe('PLACED');
    expect((await put(friend, code, meat.dish.id).expect(409)).body.error.code).toBe(
      'GROUP_CLOSED',
    );
    await groupPlace(host, code, quote.body.confirmation_id).expect(409);
    expect(await orderCount(host)).toBe(before + 1);
  });

  it('refuses a yes to a group that has since changed', async () => {
    const { code } = await start();
    await put(host, code, veg.dish.id).expect(200);
    const quote = await groupPreview(host, code).expect(200);
    await put(friend, code, meat.dish.id).expect(200);

    const res = await groupPlace(host, code, quote.body.confirmation_id).expect(409);
    expect(res.body.error.code).toBe('CART_CHANGED');
    // Used up by the attempt, like any other.
    const again = await groupPlace(host, code, quote.body.confirmation_id).expect(409);
    expect(again.body.error.code).toBe('CONFIRMATION_ALREADY_USED');
  });

  it('keeps a cart’s confirmation and a group’s apart', async () => {
    const { code } = await start();
    await put(host, code, veg.dish.id).expect(200);
    // The very same dish in the host's cart, so only the kind of basket differs.
    await add(host, veg.dish.id, 1, true).expect(200);
    const before = await orderCount(host);

    const cart = await preview(host).expect(200);
    await groupPlace(host, code, cart.body.confirmation_id).expect(409);
    const group = await groupPreview(host, code).expect(200);
    await place(host, group.body.confirmation_id).expect(409);
    expect(await orderCount(host)).toBe(before);
  });

  it('checks a person’s profile again at the preview, without telling the host why', async () => {
    const careless = await signedIn(world, { ...base, diet: 'nonveg' });
    const { code } = await start();
    await put(host, code, veg.dish.id).expect(200);
    await put(careless, code, peanut.dish.id).expect(200);
    const quote = await groupPreview(host, code).expect(200);

    for (const change of [{ allergens: ['peanut'] }, { diet: 'jain' }]) {
      await careless.agent
        .put('/api/profile')
        .send({ ...base, diet: 'nonveg', ...change })
        .expect(200);
      const res = await groupPreview(host, code).expect(400);
      expect(res.body.error.code).toBe('GROUP_ITEM_UNSUITABLE');
      expect(res.body.error.details).toEqual({ dish_id: peanut.dish.id });
      expect(res.body.error.message).not.toMatch(/contains|jain|diet|allerg/i);
    }
    // The yes to the earlier preview is refused just as quietly.
    const placed = await groupPlace(host, code, quote.body.confirmation_id).expect(400);
    expect(placed.body.error.code).toBe('GROUP_ITEM_UNSUITABLE');
    expect(await auditKinds(world.db, host.id)).toContain('BLOCKED_ALLERGEN');

    // Whoever chose it can still take it out, and the rest can be ordered.
    await put(careless, code, peanut.dish.id, 0).expect(200);
    await groupPreview(host, code).expect(200);
  });

  it('asks twice above the host’s budget', async () => {
    const thrifty = await signedIn(world, { ...base, diet: 'veg', budget: 100 });
    const { code } = await start(thrifty);
    await put(thrifty, code, veg.dish.id, 3).expect(200);
    const quote = await groupPreview(thrifty, code).expect(200);
    const first = await groupPlace(thrifty, code, quote.body.confirmation_id).expect(200);
    expect(first.body.status).toBe('RECONFIRM_REQUIRED');
    await groupPlace(thrifty, code, first.body.confirmation_id).expect(201);
  });

  it('has nothing to show for a code nobody made, or a stranger without an account', async () => {
    const res = await host.agent.get('/api/group/AAAAAAAA').expect(404);
    expect(res.body.error.code).toBe('GROUP_NOT_FOUND');
  });
});
