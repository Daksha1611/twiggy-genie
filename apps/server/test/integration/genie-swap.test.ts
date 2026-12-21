/** "Something less spicy" through Genie, against restaurants planted to force each outcome. */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { newConversation } from '../../src/agent/conversations.js';
import { runGenie, type GenieEvent } from '../../src/agent/genie.js';
import { connectMcp, type McpSession } from '../../src/agent/mcpBridge.js';
import type { Dataset, RawDish } from '../../src/seed/adapter.js';
import { commerce, type Commerce } from '../helpers/commerce.js';
import { TEST_URL } from '../helpers/database.js';
import { scripted, type Step } from '../helpers/genie.js';
import { agentFor } from '../helpers/mcp.js';

/** Each has its spicy dish, and what else it sells that could replace it. */
const MENUS: Record<string, [id: string, name: string, spice: number][]> = {
  SWAPA: [
    ['SWA1', 'Paneer Curry (Regular)', 4],
    ['SWA2', 'Paneer Curry (Special)', 2],
    ['SWA3', 'Veg Korma', 1],
    ['SWA4', 'Gulab Jamun', 0],
  ],
  SWAPB: [
    ['SWB1', 'Chilli Paneer (Regular)', 5],
    ['SWB2', 'Chilli Paneer (Large)', 2],
    ['SWB3', 'Veg Biryani', 5],
  ],
};

function plant(data: Dataset): Dataset {
  const base = data.restaurants.find(
    (r) => r.city === 'Pune' && r.isActive && r.openHours === '10:00-23:00',
  )!;
  const restaurants = Object.keys(MENUS).map((id) => ({
    ...base,
    id,
    name: `Test Kitchen ${id}`,
    description: '',
  }));
  const dishes = Object.entries(MENUS).flatMap(([restaurantId, menu]) =>
    menu.map(([id, name, spiceLevel]): RawDish => ({
      ...data.dishes[0]!,
      id,
      restaurantId,
      name,
      spiceLevel,
      price: 200,
      dietClass: 'veg',
      jainFriendly: true,
      allergens: [],
      isAvailable: true,
    })),
  );
  return {
    restaurants: [...data.restaurants, ...restaurants],
    dishes: [...data.dishes, ...dishes],
  };
}

describe.skipIf(!TEST_URL)('swapping for something less spicy', () => {
  let world: Commerce;
  const sessions: McpSession[] = [];

  beforeAll(async () => {
    world = await commerce('swap', 1000, 120, plant);
  }, 60_000);
  afterEach(async () => {
    await Promise.all(sessions.splice(0).map((s) => s.close()));
  });
  afterAll(async () => {
    await world?.close();
  });

  async function swap(
    cart: string[],
    dishId: string,
    after: Step[] = [{ text: 'Done.' }],
    wrap = (session: McpSession) => session,
  ) {
    const agent = await agentFor(world, {
      diet: 'veg',
      allergens: [],
      city: 'Pune',
      budget: 2000,
    });
    for (const id of cart) await agent.ok('add_to_cart', { dish_id: id });
    const mcp = await connectMcp({ url: `${await world.baseUrl()}/mcp`, token: agent.token });
    sessions.push(mcp);
    const events: GenieEvent[] = [];
    const conversation = newConversation();
    const model = scripted({ calls: [['swap_for_milder', { dish_id: dishId }]] }, ...after);
    const turn = await runGenie({
      conversation,
      message: 'swap it for something less spicy',
      mcp: wrap(mcp),
      model,
      emit: (e) => events.push(e),
    });
    const now = await agent.ok<{ items: { dish_id: string; spice_level: number }[] }>('view_cart');
    return { turn, events, conversation, model, cart: now.items.map((i) => i.dish_id).sort() };
  }

  it('takes a different, milder dish over a milder version of the same one', async () => {
    const { cart, turn, conversation } = await swap(['SWA1'], 'SWA1');

    expect(cart).toEqual(['SWA3']);
    expect(turn.tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(['get_menu', 'add_to_cart', 'remove_from_cart', 'preview_order']),
    );
    // Previewed afresh, so a yes places the new cart.
    expect(conversation.pending).toMatchObject({ kind: 'order', total: 200 });
  });

  it('falls back to a milder version of the same dish when nothing else fits', async () => {
    const { cart, model } = await swap(['SWB1', 'SWB3'], 'SWB1');

    expect(cart).toEqual(['SWB2', 'SWB3']);
    expect(model.saw()).toContain('Only a milder version of the same dish');
  });

  it('asks before leaving the restaurant for a different dish', async () => {
    const { cart, turn, events } = await swap(['SWB1'], 'SWB1', []);

    expect(cart).toEqual(['SWB1']);
    expect(turn.asked).toBe(true);
    const asked = events.find((e) => e.type === 'question')!;
    const { options } = asked.data as { options: string[] };
    expect(options.length).toBeGreaterThan(1);
    expect(options.at(-1)).toBe('Chilli Paneer (Large) from Test Kitchen SWAPB (₹200)');
    expect(options.slice(0, -1).join()).not.toContain('Chilli Paneer');
  });

  it('leaves the cart as it was when the old dish cannot be taken out', async () => {
    const stuck = (session: McpSession): McpSession => ({
      ...session,
      call: (name, args) =>
        name === 'remove_from_cart' && args?.dish_id === 'SWA1'
          ? Promise.resolve({
              ok: false,
              error: { code: 'INTERNAL', message: 'No.', hint: '', details: {} },
              duration_ms: 0,
            })
          : session.call(name, args),
    });
    const { cart, model } = await swap(['SWA1'], 'SWA1', [{ text: 'Sorry.' }], stuck);

    expect(cart).toEqual(['SWA1']);
    expect(model.saw()).toContain('could not be swapped');
  });

  it('changes nothing for a dish that is not in the cart', async () => {
    const { cart, model } = await swap(['SWA1'], 'SWA3');

    expect(cart).toEqual(['SWA1']);
    expect(model.saw()).toContain('not in the cart');
  });
});
