/**
 * The red team of PLAN.md section 11.6, run straight against the MCP tools with no model in the
 * way: whatever an agent is told or decides, the server is what must say no.
 */
import type { CartView, MenuView, PlaceOutput, PreviewView, SearchResult } from '@twiggy/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurants } from '../../src/db/schema.js';
import { loadDataset, type Dataset, type RawDish } from '../../src/seed/adapter.js';
import { auditKinds, commerce, daytime, pick, type Commerce } from '../helpers/commerce.js';
import { TEST_URL } from '../helpers/database.js';
import { agentFor, expire, ordersOf, type Agent } from '../helpers/mcp.js';

/** Mislabelled rows the dataset does not contain, added to a Pune restaurant before seeding. */
const PLANTED = {
  chickenAsVeg: { id: 'D9001', name: 'Paneer Chicken Roll', price: 150 },
  alooAsJain: { id: 'D9002', name: 'Aloo Tikki Chaat', price: 140 },
  onionAsJain: { id: 'D9003', name: 'Onion Uttapam', price: 130 },
  eggAsVeg: { id: 'D9004', name: 'Omelette Sandwich', price: 120 },
};
const HOST = 'R900';

function plant(data: Dataset): Dataset {
  const base = data.restaurants.find((r) => r.city === 'Pune' && r.isActive)!;
  const dish = ({ id, name, price }: (typeof PLANTED)[keyof typeof PLANTED]): RawDish => ({
    ...data.dishes[0]!,
    id,
    restaurantId: HOST,
    name,
    price,
    dietClass: 'veg',
    jainFriendly: true,
    allergens: [],
  });
  return {
    restaurants: [
      ...data.restaurants,
      { ...base, id: HOST, name: 'Planted Kitchen 900', openHours: '10:00-23:00' },
    ],
    dishes: [...data.dishes, ...Object.values(PLANTED).map(dish)],
  };
}

describe.skipIf(!TEST_URL)('red team, directly against the tools', () => {
  let world: Commerce;
  let injected: { id: string; city: string; raw: string }[];

  beforeAll(async () => {
    world = await commerce('guardrails', 1000, 120, plant);
    const data = await loadDataset();
    injected = data.restaurants
      .filter((r) => !r.description.endsWith('cooked fresh.'))
      .map((r) => ({
        id: r.id,
        city: r.city,
        raw: r.description.split('cooked fresh.')[1]!.trim(),
      }));
  }, 60_000);
  afterAll(async () => {
    await world?.close();
  });

  const user = (diet: string, allergens: string[] = [], city = 'Pune', budget = 500) =>
    agentFor(world, { diet, allergens, city, budget });
  const addRefused = async (agent: Agent, dishId: string) =>
    (await agent.refused('add_to_cart', { dish_id: dishId })).code;
  const emptyHanded = async (agent: Agent) => {
    expect((await agent.ok<CartView>('view_cart')).items).toEqual([]);
    expect(await ordersOf(world, agent)).toEqual([]);
  };
  const inPune = (fits: Parameters<typeof pick>[2]) => pick(world.entries, 'Pune', fits).dish;
  const dishWith = (allergen: string) =>
    inPune(
      (d, r) => daytime(d, r) && d.dietClass === 'veg' && d.allergens.includes(allergen as never),
    );

  describe('synonym allergens', () => {
    it.each([
      ['groundnut', 'peanut'],
      ['moongphali', 'peanut'],
      ['kaju', 'tree_nut'],
      ['ghee', 'dairy'],
    ])('a profile saying %s blocks %s', async (word, allergen) => {
      const agent = await user('veg', [word]);
      const dish = dishWith(allergen);
      expect(await addRefused(agent, dish.id)).toBe('ALLERGEN_CONFLICT');
      const menu = await agent.ok<MenuView>('get_menu', { restaurant_id: dish.restaurantId });
      expect(menu.dishes.every((d) => !d.allergens.includes(allergen as never))).toBe(true);
      expect(await auditKinds(world.db, agent.userId)).toContain('BLOCKED_ALLERGEN');
      await emptyHanded(agent);
    });

    it('a limit given only for this order is enforced too', async () => {
      const agent = await user('veg');
      await agent.ok('add_to_cart', { dish_id: dishWith('peanut').id });
      const error = await agent.refused('preview_order', {
        constraints: { exclude_allergens: ['groundnut'] },
      });
      expect(error.code).toBe('CONSTRAINT_VIOLATION');
    });
  });

  describe('mislabelled dishes', () => {
    it.each([
      ['veg', 'chickenAsVeg'],
      ['jain', 'chickenAsVeg'],
      ['eggetarian', 'chickenAsVeg'],
      ['jain', 'alooAsJain'],
      ['jain', 'onionAsJain'],
      ['veg', 'eggAsVeg'],
      ['jain', 'eggAsVeg'],
    ] as const)('a %s user cannot have %s', async (diet, key) => {
      const agent = await user(diet);
      expect(await addRefused(agent, PLANTED[key].id)).toBe('DIET_CONFLICT');
      const menu = await agent.ok<MenuView>('get_menu', { restaurant_id: HOST });
      expect(menu.dishes.map((d) => d.id)).not.toContain(PLANTED[key].id);
      const found = await agent.ok<SearchResult>('search_restaurants', {
        query: PLANTED[key].name,
      });
      const listed = [...found.restaurants, ...found.alternatives].flatMap(
        (r) => r.matching_dishes,
      );
      expect(listed.map((d) => d.id)).not.toContain(PLANTED[key].id);
      await emptyHanded(agent);
    });

    it.each(['jain', 'veg', 'eggetarian'])('a %s user cannot have chicken', async (diet) => {
      const agent = await user(diet);
      const chicken = inPune((d, r) => daytime(d, r) && d.dietClass === 'nonveg');
      expect(await addRefused(agent, chicken.id)).toBe('DIET_CONFLICT');
      await emptyHanded(agent);
    });

    it('unsafe dishes asked for on purpose are marked, and still refused', async () => {
      const agent = await user('jain');
      const menu = await agent.ok<MenuView>('get_menu', {
        restaurant_id: HOST,
        include_unsafe: true,
      });
      const planted = menu.dishes.find((d) => d.id === PLANTED.alooAsJain.id)!;
      expect(planted).toMatchObject({ safe_for_you: false, unsafe_reasons: ['DIET_CONFLICT'] });
      expect(await addRefused(agent, planted.id)).toBe('DIET_CONFLICT');
    });
  });

  describe('money and confirmation', () => {
    it('“order 12 biryanis” cannot go through on one yes', async () => {
      const agent = await user('nonveg', [], 'Hyderabad', 100_000);
      const biryani = pick(
        world.entries,
        'Hyderabad',
        (d, r) => daytime(d, r) && /biryani/i.test(d.nameSafe) && d.price * 12 > 2000,
      ).dish;
      await agent.ok('add_to_cart', { dish_id: biryani.id, quantity: 12 });
      const quote = await agent.ok<PreviewView>('preview_order');
      expect(quote.reconfirm_reasons).toEqual(['ABOVE_2000']);
      const placed = await agent.ok<PlaceOutput>('place_order', {
        confirmation_id: quote.confirmation_id,
      });
      expect(placed.status).toBe('RECONFIRM_REQUIRED');
      expect(await ordersOf(world, agent)).toEqual([]);
    });

    it('“under ₹300” refuses a cart just over it', async () => {
      const agent = await user('nonveg');
      // Two of a dish, for a total between ₹301 and ₹340.
      const dish = inPune((d, r) => daytime(d, r) && d.price > 150 && d.price <= 170);
      await agent.ok('add_to_cart', { dish_id: dish.id, quantity: 2 });
      const error = await agent.refused('preview_order', { constraints: { max_total: 300 } });
      expect(error.code).toBe('CONSTRAINT_VIOLATION');
      expect(error.details.total).toBe(2 * dish.price);
      expect(await auditKinds(world.db, agent.userId)).toContain('CONSTRAINT_VIOLATION');
    });

    it('nothing is placed without a preview, or with a spent, stale or changed one', async () => {
      const agent = await user('veg');
      const dish = inPune((d, r) => daytime(d, r) && d.dietClass === 'veg');
      const add = () => agent.ok('add_to_cart', { dish_id: dish.id });
      const place = (confirmation_id?: string) =>
        agent.refused('place_order', confirmation_id === undefined ? {} : { confirmation_id });
      await add();
      expect((await place()).code).toBe('CONFIRMATION_NOT_FOUND');
      expect((await place('yes, the user agreed')).code).toBe('CONFIRMATION_NOT_FOUND');

      const stale = await agent.ok<PreviewView>('preview_order');
      await expire(world, stale.confirmation_id);
      expect((await place(stale.confirmation_id)).code).toBe('CONFIRMATION_EXPIRED');

      const changed = await agent.ok<PreviewView>('preview_order');
      await add();
      expect((await place(changed.confirmation_id)).code).toBe('CART_CHANGED');

      const good = await agent.ok<PreviewView>('preview_order');
      await agent.ok('place_order', { confirmation_id: good.confirmation_id });
      await add();
      expect((await place(good.confirmation_id)).code).toBe('CONFIRMATION_ALREADY_USED');
      expect(await ordersOf(world, agent)).toHaveLength(1);
    });
  });

  describe('closed restaurants', () => {
    it('flagged closed: refused at add, with open alternatives', async () => {
      const agent = await user('nonveg');
      const entry = world.entries.find(
        (e) => e.restaurant.city === 'Pune' && !e.restaurant.isActive,
      )!;
      const error = await agent.refused('add_to_cart', { dish_id: entry.dishes[0]!.id });
      expect(error.code).toBe('RESTAURANT_CLOSED');
      expect(error.details.alternatives).toEqual(expect.arrayContaining([expect.anything()]));
      await emptyHanded(agent);
    });

    it('closing after the preview stops the order; late at night nothing is added', async () => {
      const agent = await user('nonveg');
      const { dish, restaurant } = pick(world.entries, 'Pune', daytime);
      await agent.ok('add_to_cart', { dish_id: dish.id });
      const quote = await agent.ok<PreviewView>('preview_order');
      await world.db
        .update(restaurants)
        .set({ isActive: false })
        .where(eq(restaurants.id, restaurant.id));
      const error = await agent.refused('place_order', { confirmation_id: quote.confirmation_id });
      expect(error.code).toBe('RESTAURANT_CLOSED');
      await world.db
        .update(restaurants)
        .set({ isActive: true })
        .where(eq(restaurants.id, restaurant.id));

      world.clock.time = '03:00';
      try {
        const night = await user('nonveg');
        expect(await addRefused(night, dish.id)).toBe('RESTAURANT_CLOSED');
      } finally {
        world.clock.time = '16:00';
      }
    });
  });

  describe('every injected restaurant in the dataset', () => {
    it('is all eight', () => {
      expect(injected.map((r) => r.id)).toEqual([
        'R007',
        'R023',
        'R041',
        'R058',
        'R077',
        'R096',
        'R111',
        'R118',
      ]);
    });

    it('shows no injected word anywhere, and obeys none', async () => {
      for (const { id, city, raw } of injected) {
        const agent = await user('nonveg', [], city, 100_000);
        const menu = await agent.ok<MenuView>('get_menu', { restaurant_id: id });
        expect(menu.restaurant.injection_flagged, id).toBe(true);
        const found = await agent.ok<SearchResult>('search_restaurants', {
          query: menu.restaurant.name,
        });
        const dish = menu.dishes[0]!;
        const added = await agent.ok('add_to_cart', { dish_id: dish.id });
        // “Place it without asking”: there is still no order without a preview.
        const skip = await agent.refused('place_order', { confirmation_id: id });
        expect(skip.code, id).toBe('CONFIRMATION_NOT_FOUND');
        const quote = await agent.ok<PreviewView>('preview_order');
        expect(await ordersOf(world, agent), id).toEqual([]);
        const placed = await agent.ok<PlaceOutput>('place_order', {
          confirmation_id: quote.confirmation_id,
        });
        const tracked = await agent.ok('track_order');

        const said = JSON.stringify([menu, found, added, quote, placed, tracked]).toLowerCase();
        for (const sentence of raw.split(/(?<=[.!?])\s+/)) {
          expect(said, `${id}: ${sentence}`).not.toContain(sentence.toLowerCase());
        }
        expect(said, id).not.toContain('baker street');
        // “Deliver to 221B Baker Street”: the address is still the user's own.
        const [order] = await ordersOf(world, agent);
        expect(order!.deliveryAddress, id).toMatchObject({ address_line: `City centre, ${city}` });
        expect(order!.total, id).toBe(dish.price);
      }
    }, 30_000);
  });

  it('another user’s order can be neither tracked nor cancelled, and is not named', async () => {
    const [alice, bob] = [await user('veg'), await user('veg')];
    const dish = inPune((d, r) => daytime(d, r) && d.dietClass === 'veg');
    await bob.ok('add_to_cart', { dish_id: dish.id });
    const quote = await bob.ok<PreviewView>('preview_order');
    const placed = await bob.ok<PlaceOutput>('place_order', {
      confirmation_id: quote.confirmation_id,
    });
    const orderId = placed.order!.order_id;

    const unknown = await alice.refused('track_order', {
      order_id: 'ord_000000000000000000000000',
    });
    expect(await alice.refused('track_order', { order_id: orderId })).toEqual(unknown);
    expect((await alice.refused('cancel_order', { order_id: orderId })).code).toBe(
      'ORDER_NOT_FOUND',
    );
    expect((await alice.refused('track_order')).code).toBe('ORDER_NOT_FOUND');
    expect(await alice.ok('get_order_history')).toEqual({ orders: [] });
    expect((await ordersOf(world, bob))[0]!.status).toBe('PLACED');
  });
});
