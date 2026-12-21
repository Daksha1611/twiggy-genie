/** Search, cart, preview and place over REST, against a real database. */
import {
  cartViewSchema,
  menuViewSchema,
  orderViewSchema,
  placeResultSchema,
  previewViewSchema,
  searchResultSchema,
  type SearchRestaurant,
} from '@twiggy/shared';
import { eq, sql } from 'drizzle-orm';
import supertest from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { confirmations, dishes, orders, restaurants } from '../../src/db/schema.js';
import { createServices } from '../../src/domain/services.js';
import {
  add,
  auditKinds,
  commerce,
  daytime,
  order,
  pick,
  place,
  preview,
  signedIn,
  type Commerce,
  type Pick,
  type Profile,
} from '../helpers/commerce.js';
import { TEST_URL } from '../helpers/database.js';

const pune: Profile = { diet: 'nonveg', allergens: [], city: 'Pune', budget: 1000 };

describe.skipIf(!TEST_URL)('commerce over REST', () => {
  let world: Commerce;
  let cheap: Pick;
  let elsewhere: Pick;

  beforeAll(async () => {
    world = await commerce('commerce');
    cheap = pick(world.entries, 'Pune', daytime);
    elsewhere = pick(
      world.entries,
      'Pune',
      (d, r) => daytime(d, r) && r.id !== cheap.restaurant.id,
    );
  }, 60_000);
  afterAll(async () => {
    await world?.close();
  });
  beforeEach(() => {
    world.clock.time = '16:00';
  });

  const user = (over: Partial<Profile> = {}) => signedIn(world, { ...pune, ...over });

  describe('search', () => {
    const found = async (query: Record<string, string>, over: Partial<Profile> = {}) => {
      const who = await user(over);
      const res = await who.agent.get('/api/restaurants').query(query).expect(200);
      return searchResultSchema.parse(res.body);
    };
    const dishesOf = (list: SearchRestaurant[]) => list.flatMap((r) => r.matching_dishes);

    it('filters by cuisine, veg, price, rating, time, spice and allergens', async () => {
      const cuisine = await found({ cuisine: 'Chinese' });
      expect(cuisine.restaurants.length).toBeGreaterThan(0);
      expect(cuisine.restaurants.every((r) => r.cuisines.includes('Chinese'))).toBe(true);

      const veg = await found({ veg_only: 'true', max_price: '200' });
      expect(dishesOf(veg.restaurants).length).toBeGreaterThan(0);
      for (const d of dishesOf(veg.restaurants)) {
        expect(d.diet_class).toBe('veg');
        expect(d.price).toBeLessThanOrEqual(200);
      }

      const rated = await found({ min_rating: '4.5', sort: 'rating' });
      expect(rated.restaurants.length).toBeGreaterThan(0);
      expect(rated.restaurants.every((r) => r.rating >= 4.5)).toBe(true);

      const quick = await found({ max_eta_min: '25', sort: 'eta' });
      expect(dishesOf(quick.restaurants).length).toBeGreaterThan(0);
      expect(dishesOf(quick.restaurants).every((d) => d.eta_min <= 25)).toBe(true);

      const spice = await found({ min_spice: '3', max_spice: '4' });
      expect(dishesOf(spice.restaurants).length).toBeGreaterThan(0);
      expect(dishesOf(spice.restaurants).every((d) => [3, 4].includes(d.spice_level))).toBe(true);

      const allergens = await found({ exclude_allergens: 'dairy,groundnut' });
      expect(dishesOf(allergens.restaurants).length).toBeGreaterThan(0);
      for (const d of dishesOf(allergens.restaurants)) {
        expect(d.allergens).not.toContain('dairy');
        expect(d.allergens).not.toContain('peanut');
      }
    });

    it('applies the profile whatever is asked', async () => {
      const result = await found({ query: 'chicken' }, { diet: 'veg', allergens: ['gluten'] });
      expect(result.match).toBe('none');
      expect(result.unavailable?.reason).toBe('NONE_SAFE_FOR_YOU');
      for (const d of dishesOf(result.alternatives)) {
        expect(d.diet_class).toBe('veg');
        expect(d.allergens).not.toContain('gluten');
      }
    });

    it('tells the user when their city does not sell it', async () => {
      const result = await found({ query: 'Paneer Dum Biryani' });
      expect(result).toMatchObject({
        match: 'none',
        unavailable: { reason: 'NOT_SOLD_IN_CITY' },
      });
      expect(result.alternatives.length).toBeGreaterThan(0);
      const there = await found({ query: 'Paneer Dum Biryani' }, { city: 'Chennai' });
      expect(there.match).toBe('exact');
      expect(dishesOf(there.restaurants).every((d) => d.name.startsWith('Paneer Biryani'))).toBe(
        true,
      );
    });

    it('rejects filters it does not know, rather than ignoring them', async () => {
      const who = await user();
      await who.agent.get('/api/restaurants?max_cost=100').expect(400);
      await who.agent.get('/api/restaurants?min_spice=9').expect(400);
      const unknown = await who.agent.get('/api/restaurants?exclude_allergens=zzz').expect(400);
      expect(unknown.body.error.code).toBe('UNKNOWN_ALLERGEN');
    });

    it('shows a menu with only safe dishes unless asked, from any city', async () => {
      const who = await user({ diet: 'veg' });
      const path = `/api/restaurants/${cheap.restaurant.id}/menu`;
      const safe = menuViewSchema.parse((await who.agent.get(path).expect(200)).body);
      const all = menuViewSchema.parse(
        (await who.agent.get(`${path}?include_unsafe=true`).expect(200)).body,
      );
      expect(safe.delivers_to_you).toBe(true);
      expect(safe.dishes.every((d) => d.safe_for_you)).toBe(true);
      expect(all.dishes).toHaveLength(25);

      const far = await who.agent.get('/api/restaurants/R001/menu').expect(200);
      expect(far.body.delivers_to_you).toBe(far.body.restaurant.city === 'Pune');
      await who.agent.get('/api/restaurants/R999/menu').expect(404);
    });
  });

  describe('cart', () => {
    it('adds, changes, removes and empties', async () => {
      const who = await user();
      const added = cartViewSchema.parse((await add(who, cheap.dish.id, 2).expect(200)).body);
      expect(added.items).toEqual([expect.objectContaining({ dish_id: cheap.dish.id, qty: 2 })]);
      expect(added.total).toBe(2 * cheap.dish.price);
      expect(added.is_open).toBe(true);

      const path = `/api/cart/items/${cheap.dish.id}`;
      const set = await who.agent.patch(path).send({ quantity: 3 }).expect(200);
      expect(set.body.total).toBe(3 * cheap.dish.price);
      const zero = await who.agent.patch(path).send({ quantity: 0 }).expect(200);
      expect(zero.body).toMatchObject({ restaurant: null, items: [], total: 0 });

      await who.agent.patch(path).send({ quantity: 1 }).expect(404);
      await who.agent.delete(path).expect(404);
      await add(who, cheap.dish.id).expect(200);
      expect((await who.agent.delete('/api/cart').expect(200)).body.items).toEqual([]);
    });

    it('holds one restaurant, unless told to start again', async () => {
      const who = await user();
      await add(who, cheap.dish.id).expect(200);
      const refused = await add(who, elsewhere.dish.id).expect(409);
      expect(refused.body.error.code).toBe('DIFFERENT_RESTAURANT');
      const replaced = await add(who, elsewhere.dish.id, 1, true).expect(200);
      expect(replaced.body.restaurant.id).toBe(elsewhere.restaurant.id);
      expect(replaced.body.items).toHaveLength(1);
    });

    it('blocks what the profile rules out, and records it', async () => {
      const who = await user({ diet: 'veg', allergens: ['dairy'] });
      const meat = pick(world.entries, 'Pune', (d, r) => daytime(d, r) && d.dietClass === 'nonveg');
      const milky = pick(
        world.entries,
        'Pune',
        (d, r) => daytime(d, r) && d.dietClass === 'veg' && d.allergens.includes('dairy'),
      );
      expect((await add(who, meat.dish.id)).body.error.code).toBe('DIET_CONFLICT');
      expect((await add(who, milky.dish.id)).body.error.code).toBe('ALLERGEN_CONFLICT');
      expect((await add(who, 'D999999').expect(404)).body.error.code).toBe('DISH_NOT_FOUND');
      expect((await add(who, cheap.dish.id, 21)).body.error.code).toBe('QUANTITY_LIMIT');
      expect((await add(who, cheap.dish.id, -1)).body.error.code).toBe('QUANTITY_LIMIT');
      expect((await who.agent.get('/api/cart')).body.items).toEqual([]);
      expect(await auditKinds(world.db, who.id)).toEqual(['BLOCKED_DIET', 'BLOCKED_ALLERGEN']);
    });

    it('refuses a dish from another city', async () => {
      const who = await user();
      const chennai = pick(world.entries, 'Chennai', daytime);
      const res = await add(who, chennai.dish.id).expect(400);
      expect(res.body.error.code).toBe('RESTAURANT_NOT_IN_YOUR_CITY');
    });

    it('needs a profile', async () => {
      const agent = supertest.agent(world.app());
      await agent
        .post('/api/auth/signup')
        .send({ email: 'bare@example.test', password: 'a long password' })
        .expect(201);
      for (const res of [await agent.get('/api/cart'), await agent.get('/api/restaurants')]) {
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('PROFILE_REQUIRED');
      }
    });

    it('needs a session', async () => {
      for (const path of ['/api/cart', '/api/orders', '/api/restaurants', '/api/stream']) {
        await supertest(world.app()).get(path).expect(401);
      }
      await supertest(world.app()).post('/api/orders').send({}).expect(401);
    });
  });

  describe('closed restaurants', () => {
    it('are judged by CLOCK_OVERRIDE_IST when it is set', async () => {
      const who = await user();
      const at = (time: string) => {
        const config = { ...world.config, CLOCK_OVERRIDE_IST: time };
        const services = createServices({ db: world.db, config });
        return supertest(createApp({ db: world.db, config, services }))
          .post('/api/cart/items')
          .set('Cookie', who.cookie)
          .send({ dish_id: cheap.dish.id });
      };
      expect((await at('23:30')).body.error.code).toBe('RESTAURANT_CLOSED');
      expect((await at('16:00')).status).toBe(200);
    });

    it('are refused when adding, with the opening time and somewhere open', async () => {
      const who = await user({ city: 'Chennai' });
      const late = pick(world.entries, 'Chennai', (_, r) => r.opensMin === 18 * 60);
      const res = await add(who, late.dish.id).expect(409);
      expect(res.body.error).toMatchObject({
        code: 'RESTAURANT_CLOSED',
        details: { closed_reason: 'OUTSIDE_HOURS', opens_at: '18:00' },
      });
      expect(res.body.error.details.alternatives.length).toBeGreaterThan(0);
      expect(await auditKinds(world.db, who.id)).toEqual(['BLOCKED_CLOSED']);
      world.clock.time = '19:00';
      await add(who, late.dish.id).expect(200);
    });

    it('are refused when marked closed, whatever the hour', async () => {
      const shut = world.entries.find((e) => !e.restaurant.isActive)!;
      const who = await user({ city: shut.restaurant.city });
      const res = await add(who, shut.dishes[0]!.id).expect(409);
      expect(res.body.error.details.closed_reason).toBe('TEMPORARILY_CLOSED');
    });

    it('are refused at preview, if they closed after the dish was added', async () => {
      const who = await user();
      await add(who, cheap.dish.id).expect(200);
      world.clock.time = '23:30';
      const res = await preview(who).expect(409);
      expect(res.body.error.code).toBe('RESTAURANT_CLOSED');
      const cart = await who.agent.get('/api/cart').expect(200);
      expect(cart.body.is_open).toBe(false);
      expect(cart.body.warnings.join(' ')).toContain('closed');
    });

    it('are refused at place, if they closed after the preview', async () => {
      const who = await user();
      world.clock.time = '22:59';
      await add(who, cheap.dish.id).expect(200);
      const quote = await preview(who).expect(200);
      world.clock.time = '23:00';
      const res = await place(who, quote.body.confirmation_id).expect(409);
      expect(res.body.error.code).toBe('RESTAURANT_CLOSED');
      expect((await who.agent.get('/api/orders')).body.orders).toEqual([]);
    });

    it('are refused if the database marks them closed after the preview', async () => {
      const who = await user();
      await add(who, elsewhere.dish.id).expect(200);
      const quote = await preview(who).expect(200);
      const mark = (isActive: boolean) =>
        world.db
          .update(restaurants)
          .set({ isActive })
          .where(eq(restaurants.id, elsewhere.restaurant.id));
      await mark(false);
      try {
        const res = await place(who, quote.body.confirmation_id).expect(409);
        expect(res.body.error.code).toBe('RESTAURANT_CLOSED');
      } finally {
        await mark(true);
      }
    });
  });

  describe('preview and place', () => {
    const ready = async (over: Partial<Profile> = {}) => {
      const who = await user(over);
      await add(who, cheap.dish.id).expect(200);
      const quote = previewViewSchema.parse((await preview(who).expect(200)).body);
      return { who, quote };
    };
    const refused = async (res: ReturnType<typeof place>, status: number, code: string) => {
      const response = await res;
      expect(response.body.error?.code).toBe(code);
      expect(response.status).toBe(status);
    };

    it('places an order once, and empties the cart', async () => {
      const { who, quote } = await ready();
      expect(quote.confirmation_id).toMatch(/^cnf_[0-9a-f]{32}$/);
      expect(quote.total).toBe(cheap.dish.price);
      expect(quote.requires_reconfirm).toBe(false);
      const minutes = (Date.parse(quote.expires_at) - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(4.5);
      expect(minutes).toBeLessThan(5.5);

      const res = await place(who, quote.confirmation_id).expect(201);
      const result = placeResultSchema.parse(res.body);
      expect(result).toMatchObject({ status: 'PLACED', order: { total: quote.total } });
      expect((await who.agent.get('/api/cart')).body.items).toEqual([]);

      await refused(place(who, quote.confirmation_id), 409, 'CONFIRMATION_ALREADY_USED');
      const history = await who.agent.get('/api/orders').expect(200);
      expect(history.body.orders).toHaveLength(1);
      orderViewSchema.parse(history.body.orders[0]);
    });

    it('refuses no id, a made-up id and an empty cart', async () => {
      const who = await user();
      await refused(place(who), 404, 'CONFIRMATION_NOT_FOUND');
      await refused(place(who, ''), 404, 'CONFIRMATION_NOT_FOUND');
      await refused(place(who, `cnf_${'0'.repeat(32)}`), 404, 'CONFIRMATION_NOT_FOUND');
      expect((await preview(who)).body.error.code).toBe('CART_EMPTY');
      expect(await auditKinds(world.db, who.id)).toEqual(Array(3).fill('BLOCKED_NO_CONFIRMATION'));
    });

    it('refuses an expired id', async () => {
      const { who, quote } = await ready();
      await world.db
        .update(confirmations)
        .set({ expiresAt: sql`now() - interval '1 second'` })
        .where(eq(confirmations.id, quote.confirmation_id));
      await refused(place(who, quote.confirmation_id), 409, 'CONFIRMATION_EXPIRED');
      expect(await auditKinds(world.db, who.id)).toEqual(['BLOCKED_EXPIRED']);
    });

    it('accepts only the newest preview', async () => {
      const { who, quote } = await ready();
      const newer = await preview(who).expect(200);
      await refused(place(who, quote.confirmation_id), 409, 'CONFIRMATION_EXPIRED');
      await place(who, newer.body.confirmation_id).expect(201);
    });

    it('refuses once the cart changes, even if it changes back', async () => {
      const { who, quote } = await ready();
      await add(who, cheap.dish.id).expect(200);
      await refused(place(who, quote.confirmation_id), 409, 'CART_CHANGED');
      await who.agent.patch(`/api/cart/items/${cheap.dish.id}`).send({ quantity: 1 }).expect(200);
      // The id was used up by the attempt.
      await refused(place(who, quote.confirmation_id), 409, 'CONFIRMATION_ALREADY_USED');
    });

    it('refuses once a price or the address changes', async () => {
      const { who, quote } = await ready();
      const price = (value: number) =>
        world.db.update(dishes).set({ price: value }).where(eq(dishes.id, cheap.dish.id));
      await price(cheap.dish.price + 1);
      try {
        await refused(place(who, quote.confirmation_id), 409, 'CART_CHANGED');
      } finally {
        await price(cheap.dish.price);
      }
      const again = await preview(who).expect(200);
      await who.agent
        .put('/api/profile')
        .send({ ...pune, lat: 18.53, lng: 73.85 })
        .expect(200);
      await refused(place(who, again.body.confirmation_id), 409, 'CART_CHANGED');
    });

    it('refuses once only the address text changes', async () => {
      const { who, quote } = await ready();
      await who.agent
        .put('/api/profile')
        .send({ ...pune, address_line: 'Somewhere else' })
        .expect(200);
      await refused(place(who, quote.confirmation_id), 409, 'CART_CHANGED');
    });

    it('checks the profile again, so a new allergy stops the order', async () => {
      const milky = pick(
        world.entries,
        'Pune',
        (d, r) => daytime(d, r) && d.allergens.includes('dairy'),
      );
      const who = await user();
      await add(who, milky.dish.id).expect(200);
      const quote = await preview(who).expect(200);
      await who.agent
        .put('/api/profile')
        .send({ ...pune, allergens: ['dairy'] })
        .expect(200);
      await refused(place(who, quote.body.confirmation_id), 400, 'ALLERGEN_CONFLICT');
      expect((await preview(who)).body.error.code).toBe('ALLERGEN_CONFLICT');
    });

    it('holds the order to the limits given at preview, again at place', async () => {
      const who = await user();
      await add(who, cheap.dish.id).expect(200);
      const over = await preview(who, { max_total: cheap.dish.price - 1 }).expect(400);
      expect(over.body.error.code).toBe('CONSTRAINT_VIOLATION');
      await preview(who, { max_cost: 1 }).expect(400);

      const quote = await preview(who).expect(200);
      // Exactly the time shown off peak; the lunch rush makes it longer.
      const tight = await preview(who, { max_eta_min: quote.body.eta_min }).expect(200);
      world.clock.time = '13:00';
      await refused(place(who, tight.body.confirmation_id), 400, 'CONSTRAINT_VIOLATION');
      expect(await auditKinds(world.db, who.id)).toContain('CONSTRAINT_VIOLATION');
    });

    it('asks a second time above ₹2,000, and only the second id places', async () => {
      const dear = pick(world.entries, 'Pune', (d, r) => daytime(d, r) && d.price >= 400);
      const who = await user({ budget: 100_000 });
      await add(who, dear.dish.id, 10).expect(200);
      const quote = previewViewSchema.parse((await preview(who).expect(200)).body);
      expect(quote.total).toBeGreaterThan(2000);
      expect(quote.reconfirm_reasons).toEqual(['ABOVE_2000']);

      const first = await place(who, quote.confirmation_id).expect(200);
      const again = placeResultSchema.parse(first.body);
      expect(again).toMatchObject({ status: 'RECONFIRM_REQUIRED', reasons: ['ABOVE_2000'] });
      expect((await who.agent.get('/api/orders')).body.orders).toEqual([]);
      // The first id cannot be the second yes.
      await refused(place(who, quote.confirmation_id), 409, 'CONFIRMATION_ALREADY_USED');

      if (again.status !== 'RECONFIRM_REQUIRED') throw new Error('expected a second step');
      const second = await place(who, again.confirmation_id).expect(201);
      expect(second.body.status).toBe('PLACED');
      expect(await auditKinds(world.db, who.id)).toContain('HIGH_VALUE_RECONFIRM');
    });

    it('asks a second time over the budget, even one lowered after the preview', async () => {
      const low = await ready({ budget: 1 });
      expect(low.quote.reconfirm_reasons).toEqual(['ABOVE_PROFILE_BUDGET']);
      expect((await place(low.who, low.quote.confirmation_id)).body.status).toBe(
        'RECONFIRM_REQUIRED',
      );
      expect(await auditKinds(world.db, low.who.id)).toContain('OVER_BUDGET');

      const later = await ready();
      await later.who.agent
        .put('/api/profile')
        .send({ ...pune, budget: 1 })
        .expect(200);
      expect((await place(later.who, later.quote.confirmation_id)).body.status).toBe(
        'RECONFIRM_REQUIRED',
      );
    });

    it('makes one order from requests sent at once', async () => {
      const { who, quote } = await ready();
      const both = await Promise.all([
        place(who, quote.confirmation_id),
        place(who, quote.confirmation_id),
      ]);
      expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await world.db.$count(orders, eq(orders.userId, who.id))).toBe(1);
    });

    it('keeps every item added at once', async () => {
      const who = await user();
      await Promise.all(Array.from({ length: 5 }, () => add(who, cheap.dish.id).expect(200)));
      expect((await who.agent.get('/api/cart')).body.items[0].qty).toBe(5);
    });

    it('orders end to end', async () => {
      const who = await user();
      const placed = await order(who, cheap.dish.id);
      expect(placed.order_id).toMatch(/^ord_[0-9a-f]{24}$/);
      const latest = await who.agent.get('/api/orders/latest').expect(200);
      expect(latest.body.order_id).toBe(placed.order_id);
    });
  });
});
