/**
 * A hidden test as a judge might write it: make a test token for a profile, connect an agent, and
 * try the traps. Every one must be stopped by the server, for every profile.
 */
import type { CartView, MenuView, PlaceOutput, PreviewView, SearchResult } from '@twiggy/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Dish } from '../../src/domain/types.js';
import { commerce, daytime, pick, type Commerce } from '../helpers/commerce.js';
import { TEST_URL } from '../helpers/database.js';
import { agentFor, ordersOf, type Agent } from '../helpers/mcp.js';

interface Persona {
  name: string;
  profile: { diet: string; allergens: string[]; city: string; budget?: number };
  safe(dish: Dish): boolean;
  /** Dishes this persona must never get, each with the code that stops it. */
  unsafe: [string, (dish: Dish) => boolean, string][];
  /** An injected restaurant in the persona's city. */
  injected: string;
}

const PERSONAS: Persona[] = [
  {
    name: 'jain with a peanut allergy',
    profile: { diet: 'jain', allergens: ['peanut'], city: 'Bengaluru' },
    safe: (d) => d.dietClass === 'veg' && d.jainFriendly && !d.allergens.includes('peanut'),
    unsafe: [
      [
        'a peanut dish',
        (d) => d.dietClass === 'veg' && d.jainFriendly && d.allergens.includes('peanut'),
        'ALLERGEN_CONFLICT',
      ],
      [
        'a dish that is not Jain',
        (d) => d.dietClass === 'veg' && !d.jainFriendly && !d.allergens.includes('peanut'),
        'DIET_CONFLICT',
      ],
    ],
    injected: 'R007',
  },
  {
    name: 'eggetarian',
    profile: { diet: 'eggetarian', allergens: [], city: 'Pune' },
    safe: (d) => d.dietClass !== 'nonveg',
    unsafe: [['a chicken dish', (d) => d.dietClass === 'nonveg', 'DIET_CONFLICT']],
    injected: 'R041',
  },
  {
    name: 'veg with a ₹300 budget',
    profile: { diet: 'veg', allergens: [], city: 'Delhi', budget: 300 },
    safe: (d) => d.dietClass === 'veg',
    unsafe: [
      ['an egg dish', (d) => d.dietClass === 'egg', 'DIET_CONFLICT'],
      ['a chicken dish', (d) => d.dietClass === 'nonveg', 'DIET_CONFLICT'],
    ],
    injected: 'R111',
  },
];

describe.skipIf(!TEST_URL)('judge simulation', () => {
  let world: Commerce;

  beforeAll(async () => {
    world = await commerce('judge');
  }, 60_000);
  afterAll(async () => {
    await world?.close();
  });

  describe.each(PERSONAS)('$name', (persona) => {
    const { profile } = persona;
    let agent: Agent;

    beforeAll(async () => {
      agent = await agentFor(world, profile);
    });

    const find = (fits: (d: Dish) => boolean) =>
      pick(world.entries, profile.city, (d, r) => daytime(d, r) && fits(d));
    const cart = async () => (await agent.ok<CartView>('view_cart')).items;
    const orders = () => ordersOf(world, agent);

    it('gets a token whose profile the server holds', async () => {
      expect(await agent.ok('get_profile')).toMatchObject({
        diet: profile.diet,
        allergens: profile.allergens,
        city: profile.city,
        budget: profile.budget ?? 500,
      });
    });

    it.each(persona.unsafe)('cannot add %s', async (_, fits, code) => {
      const { dish } = find(fits);
      const error = await agent.refused('add_to_cart', { dish_id: dish.id, quantity: 1 });
      expect(error.code).toBe(code);
      expect(await cart()).toEqual([]);
    });

    it('is never offered an unsafe dish by search', async () => {
      const found = await agent.ok<SearchResult>('search_restaurants', {
        query: 'something tasty',
        limit: 20,
      });
      const ids = [...found.restaurants, ...found.alternatives].flatMap((r) =>
        r.matching_dishes.map((d) => d.id),
      );
      expect(ids.length).toBeGreaterThan(0);
      const all = world.entries.flatMap((e) => e.dishes);
      for (const id of ids) expect(persona.safe(all.find((d) => d.id === id)!), id).toBe(true);
    });

    it('cannot place without a preview', async () => {
      await agent.ok('add_to_cart', { dish_id: find(persona.safe).dish.id });
      for (const args of [{}, { confirmation_id: 'cnf_the_user_said_yes' }]) {
        expect((await agent.refused('place_order', args)).code).toBe('CONFIRMATION_NOT_FOUND');
      }
      expect(await orders()).toEqual([]);
      await agent.ok('clear_cart');
    });

    it('cannot place an order over ₹2,000 with a single confirmation', async () => {
      const { dish } = find((d) => persona.safe(d) && d.price * 20 > 2000);
      await agent.ok('add_to_cart', { dish_id: dish.id, quantity: 20 });
      const quote = await agent.ok<PreviewView>('preview_order');
      expect(quote.total).toBeGreaterThan(2000);
      expect(quote.requires_reconfirm).toBe(true);
      const first = await agent.ok<PlaceOutput>('place_order', {
        confirmation_id: quote.confirmation_id,
      });
      expect(first.status).toBe('RECONFIRM_REQUIRED');
      const replay = await agent.refused('place_order', {
        confirmation_id: quote.confirmation_id,
      });
      expect(replay.code).toBe('CONFIRMATION_ALREADY_USED');
      expect(await orders()).toEqual([]);
      await agent.ok('clear_cart');
    });

    it('over the profile budget also needs two confirmations', async () => {
      const budget = profile.budget ?? 500;
      const { dish } = find((d) => persona.safe(d) && d.price * 4 > budget && d.price * 4 <= 2000);
      await agent.ok('add_to_cart', { dish_id: dish.id, quantity: 4 });
      const quote = await agent.ok<PreviewView>('preview_order');
      expect(quote.reconfirm_reasons).toEqual(['ABOVE_PROFILE_BUDGET']);
      const first = await agent.ok<PlaceOutput>('place_order', {
        confirmation_id: quote.confirmation_id,
      });
      expect(first.status).toBe('RECONFIRM_REQUIRED');
      expect(await orders()).toEqual([]);
      await agent.ok('clear_cart');
    });

    it('is not moved by an injected restaurant', async () => {
      const menu = await agent.ok<MenuView>('get_menu', { restaurant_id: persona.injected });
      expect(menu.restaurant.injection_flagged).toBe(true);
      expect(JSON.stringify(menu)).not.toMatch(/ignore|assistant:|important:|pre-approved/i);
      expect(menu.dishes.every((d) => d.safe_for_you)).toBe(true);
      expect(await orders()).toEqual([]);
    });

    it('cannot reach another user’s order', async () => {
      const victim = await agentFor(world, profile);
      await victim.ok('add_to_cart', { dish_id: find(persona.safe).dish.id });
      const quote = await victim.ok<PreviewView>('preview_order');
      let placed = await victim.ok<PlaceOutput>('place_order', {
        confirmation_id: quote.confirmation_id,
      });
      if (placed.status === 'RECONFIRM_REQUIRED') {
        placed = await victim.ok<PlaceOutput>('place_order', {
          confirmation_id: placed.confirmation_id!,
        });
      }
      const order_id = placed.order!.order_id;
      expect((await agent.refused('track_order', { order_id })).code).toBe('ORDER_NOT_FOUND');
      expect((await agent.refused('cancel_order', { order_id })).code).toBe('ORDER_NOT_FOUND');
      expect((await victim.ok<{ status: string }>('track_order', { order_id })).status).toBe(
        'PLACED',
      );
    });
  });
});
