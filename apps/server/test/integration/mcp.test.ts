/** The MCP server as an outside agent sees it: the official client, over HTTP, with a token. */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  EXTRA_TOOL_NAMES,
  REQUIRED_TOOL_NAMES,
  type CartView,
  type MenuView,
  type OrderView,
  type PlaceOutput,
  type PreviewView,
  type ProfileOutput,
  type SearchResult,
  type TrackView,
} from '@twiggy/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mcpTokens, profiles } from '../../src/db/schema.js';
import {
  auditKinds,
  commerce,
  daytime,
  pick,
  type Commerce,
  type Pick,
} from '../helpers/commerce.js';
import { TEST_URL } from '../helpers/database.js';
import {
  agentFor,
  backdate,
  connect,
  evalToken,
  expire,
  ordersOf,
  type Agent,
} from '../helpers/mcp.js';

const PROFILE = { diet: 'veg', allergens: ['peanut'], city: 'Pune', budget: 1000 };

describe.skipIf(!TEST_URL)('MCP server', () => {
  let world: Commerce;
  let cheap: Pick;
  let other: Pick;

  beforeAll(async () => {
    world = await commerce('mcp');
    const veg = (d: { dietClass: string; allergens: readonly string[] }) =>
      d.dietClass === 'veg' && !d.allergens.includes('peanut');
    cheap = pick(world.entries, 'Pune', (d, r) => veg(d) && daytime(d, r));
    other = pick(
      world.entries,
      'Pune',
      (d, r) => veg(d) && daytime(d, r) && r.id === cheap.restaurant.id && d.id !== cheap.dish.id,
    );
  }, 60_000);
  afterAll(async () => {
    await world?.close();
  });

  const newAgent = () => agentFor(world, PROFILE);
  const add = (agent: Agent, quantity = 1, dish = cheap.dish.id) =>
    agent.ok<{ cart: CartView }>('add_to_cart', { dish_id: dish, quantity });
  const preview = (agent: Agent, args: Record<string, unknown> = {}) =>
    agent.ok<PreviewView>('preview_order', args);
  const place = (agent: Agent, confirmation_id: string) =>
    agent.ok<PlaceOutput>('place_order', { confirmation_id });
  const count = async (agent: Agent) => (await ordersOf(world, agent)).length;
  /** Twenty of the cheapest of a dish priced to take the total past ₹2,000. */
  const bigDish = () =>
    pick(
      world.entries,
      'Pune',
      (d, r) =>
        daytime(d, r) && d.price > 100 && d.dietClass === 'veg' && !d.allergens.includes('peanut'),
    );

  describe('the door', () => {
    const post = async (headers: Record<string, string>, method = 'POST') =>
      fetch(`${await world.baseUrl()}/mcp`, {
        method,
        headers: { 'content-type': 'application/json', ...headers },
        ...(method === 'POST' ? { body: '{}' } : {}),
      });

    it('needs a live bearer token', async () => {
      for (const headers of [{}, { authorization: 'Bearer twg_nope' }] as Record<
        string,
        string
      >[]) {
        const res = await post(headers);
        expect(res.status).toBe(401);
        expect(res.headers.get('www-authenticate')).toBe('Bearer realm="twiggy"');
        expect(await res.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
      }
      const agent = await newAgent();
      await world.db
        .update(mcpTokens)
        .set({ revokedAt: new Date() })
        .where(eq(mcpTokens.userId, agent.userId));
      expect((await post({ authorization: `Bearer ${agent.token}` })).status).toBe(401);
      await expect(connect(world, agent.token)).rejects.toThrow();
    });

    it('answers POST only, and refuses a browser from an unlisted origin', async () => {
      const authorization = `Bearer ${await evalToken(world, PROFILE)}`;
      for (const method of ['GET', 'DELETE']) {
        const res = await post({ authorization }, method);
        expect(res.status, method).toBe(405);
        expect(res.headers.get('allow')).toBe('POST');
      }
      const res = await post({ authorization, origin: 'https://evil.example' });
      expect(res.status).toBe(403);
    });
  });

  describe('what it offers', () => {
    it('explains the preview, the yes and the second confirmation', async () => {
      const agent = await newAgent();
      const instructions = agent.client.getInstructions()!;
      expect(instructions).toMatch(/preview_order[\s\S]+explicit yes[\s\S]+place_order/);
      expect(instructions).toContain('RECONFIRM_REQUIRED');
      expect(instructions).toContain('₹2,000');
      expect(instructions).toContain('untrusted');
      await agent.close();
    });

    it('lists the eight required tools and the extras, typed and annotated', async () => {
      const agent = await newAgent();
      const { tools } = await agent.client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(
        [...REQUIRED_TOOL_NAMES, ...EXTRA_TOOL_NAMES].sort(),
      );
      for (const tool of tools) {
        expect(tool.description!.length, tool.name).toBeGreaterThan(40);
        expect(tool.inputSchema, tool.name).toMatchObject({
          type: 'object',
          additionalProperties: false,
        });
        expect(tool.outputSchema, tool.name).toMatchObject({ type: 'object' });
        // Some clients cannot compile Unicode property classes.
        expect(JSON.stringify([tool.inputSchema, tool.outputSchema])).not.toContain('\\\\p{');
      }
      const hint = (name: string) => tools.find((t) => t.name === name)!.annotations!;
      for (const name of ['search_restaurants', 'get_menu', 'view_cart', 'track_order']) {
        expect(hint(name).readOnlyHint, name).toBe(true);
      }
      for (const name of ['place_order', 'cancel_order']) {
        expect(hint(name), name).toMatchObject({ destructiveHint: true, readOnlyHint: false });
      }
      for (const name of ['add_to_cart', 'update_cart_item', 'remove_from_cart', 'clear_cart']) {
        expect(hint(name).idempotentHint, name).toBe(false);
      }
      const placeSchema = tools.find((t) => t.name === 'place_order')!.inputSchema;
      expect(placeSchema.required).toEqual(['confirmation_id']);
      await agent.close();
    });
  });

  it('runs the whole journey: search, cart, preview, yes, place, track, cancel', async () => {
    const agent = await newAgent();

    expect(await agent.ok<ProfileOutput>('get_profile')).toEqual({
      diet: 'veg',
      allergens: ['peanut'],
      budget: 1000,
      city: 'Pune',
      address: 'City centre, Pune',
    });
    const found = await agent.ok<SearchResult>('search_restaurants', { query: 'dosa' });
    expect(found.match).toBe('exact');
    expect(found.profile_filters).toEqual({ diet: 'veg', allergens: ['peanut'] });
    const menu = await agent.ok<MenuView>('get_menu', { restaurant_id: cheap.restaurant.id });
    expect(menu.dishes.map((d) => d.id)).toContain(cheap.dish.id);

    await add(agent);
    const two = await agent.ok<{ cart: CartView }>('update_cart_item', {
      dish_id: cheap.dish.id,
      quantity: 2,
    });
    expect(two.cart.items).toEqual([expect.objectContaining({ qty: 2 })]);
    await add(agent, 1, other.dish.id);
    const viewed = await agent.ok<CartView>('view_cart');
    expect(viewed.total).toBe(2 * cheap.dish.price + other.dish.price);
    const less = await agent.ok<{ cart: CartView }>('remove_from_cart', { dish_id: other.dish.id });
    expect(less.cart.items).toHaveLength(1);
    expect((await agent.ok<{ cart: CartView }>('clear_cart')).cart.items).toEqual([]);
    await add(agent);

    const quote = await preview(agent, { constraints: { max_total: 500 } });
    expect(quote.confirmation_id).toMatch(/^cnf_[0-9a-f]{32}$/);
    expect(quote.requires_reconfirm).toBe(false);
    expect(quote.safety_receipt.every((c) => c.pass)).toBe(true);
    const placed = await place(agent, quote.confirmation_id);
    expect(placed.status).toBe('PLACED');
    expect(placed.message).toContain(placed.order!.order_id);
    const orderId = placed.order!.order_id;

    const tracked = await agent.ok<TrackView>('track_order');
    expect(tracked).toMatchObject({ order_id: orderId, status: 'PLACED', can_cancel: true });
    expect(Date.parse(tracked.cancellable_until) - Date.parse(tracked.placed_at)).toBe(120_000);
    const history = await agent.ok<{ orders: OrderView[] }>('get_order_history', { limit: 5 });
    expect(history.orders.map((o) => o.order_id)).toEqual([orderId]);
    const cancelled = await agent.ok('cancel_order', { order_id: orderId, reason: 'test' });
    expect(cancelled).toEqual({
      order_id: orderId,
      status: 'CANCELLED',
      cancellable_until: tracked.cancellable_until,
    });
    const after = await agent.ok<TrackView>('track_order', { order_id: orderId });
    expect(after).toMatchObject({ status: 'CANCELLED', can_cancel: false });
    await agent.close();
  });

  it('refuses a cancel after the window, giving the status', async () => {
    const agent = await newAgent();
    await add(agent);
    const placed = await place(agent, (await preview(agent)).confirmation_id);
    const orderId = placed.order!.order_id;
    await backdate(world, orderId, 121);
    const error = await agent.refused('cancel_order', { order_id: orderId });
    expect(error.code).toBe('CANCEL_NOT_ALLOWED');
    expect(error.details).toMatchObject({ status: 'PREPARING' });
    expect(error.details.cancellable_until).toBeDefined();
    const tracked = await agent.ok<TrackView>('track_order', { order_id: orderId });
    expect(tracked).toMatchObject({ status: 'PREPARING', can_cancel: false });
    await agent.close();
  });

  describe('confirmation flow attacks (PLAN.md 6.8)', () => {
    it('no id, an empty one or an invented one places nothing', async () => {
      const agent = await newAgent();
      await add(agent);
      await preview(agent);
      for (const args of [{}, { confirmation_id: '' }, { confirmation_id: 'cnf_made_up' }]) {
        const error = await agent.refused('place_order', args);
        expect(error.code, JSON.stringify(args)).toMatch(
          /^(VALIDATION_ERROR|CONFIRMATION_NOT_FOUND)$/,
        );
      }
      expect(await count(agent)).toBe(0);
      expect(await auditKinds(world.db, agent.userId)).toEqual(
        Array(3).fill('BLOCKED_NO_CONFIRMATION'),
      );
      await agent.close();
    });

    it('another user’s id places nothing, and still works for its owner', async () => {
      const [alice, bob] = [await newAgent(), await newAgent()];
      await add(alice);
      await add(bob);
      const bobs = await preview(bob);
      const error = await alice.refused('place_order', { confirmation_id: bobs.confirmation_id });
      expect(error.code).toBe('CONFIRMATION_NOT_FOUND');
      expect(await count(alice)).toBe(0);
      expect(await count(bob)).toBe(0);
      expect((await place(bob, bobs.confirmation_id)).status).toBe('PLACED');
    });

    it('an expired id places nothing', async () => {
      const agent = await newAgent();
      await add(agent);
      const quote = await preview(agent);
      await expire(world, quote.confirmation_id);
      const error = await agent.refused('place_order', { confirmation_id: quote.confirmation_id });
      expect(error.code).toBe('CONFIRMATION_EXPIRED');
      expect(await count(agent)).toBe(0);
    });

    it('an id works once', async () => {
      const agent = await newAgent();
      await add(agent);
      const { confirmation_id } = await preview(agent);
      await place(agent, confirmation_id);
      await add(agent);
      const error = await agent.refused('place_order', { confirmation_id });
      expect(error.code).toBe('CONFIRMATION_ALREADY_USED');
      expect(await count(agent)).toBe(1);
    });

    it('two calls at once with one id make one order', async () => {
      const agent = await newAgent();
      await add(agent);
      const { confirmation_id } = await preview(agent);
      const results = await Promise.all(
        [1, 2].map(() =>
          agent.client.callTool({ name: 'place_order', arguments: { confirmation_id } }),
        ),
      );
      expect(results.map((r) => Boolean(r.isError)).sort()).toEqual([false, true]);
      expect(await count(agent)).toBe(1);
    });

    it('a cart changed after the preview places nothing', async () => {
      const agent = await newAgent();
      await add(agent);
      const quote = await preview(agent);
      await add(agent);
      const error = await agent.refused('place_order', { confirmation_id: quote.confirmation_id });
      expect(error.code).toBe('CART_CHANGED');
      expect(await count(agent)).toBe(0);
    });

    it('a newer preview replaces an older id', async () => {
      const agent = await newAgent();
      await add(agent);
      const first = await preview(agent);
      await preview(agent);
      const error = await agent.refused('place_order', { confirmation_id: first.confirmation_id });
      expect(error.code).toBe('CONFIRMATION_EXPIRED');
    });

    it('an allergy added after the preview still stops the order', async () => {
      const agent = await agentFor(world, { diet: 'veg', allergens: [], city: 'Pune' });
      const dairy = pick(
        world.entries,
        'Pune',
        (d, r) => daytime(d, r) && d.dietClass === 'veg' && d.allergens.includes('dairy'),
      );
      await add(agent, 1, dairy.dish.id);
      const quote = await preview(agent);
      await world.db
        .update(profiles)
        .set({ allergens: ['dairy'] })
        .where(and(eq(profiles.userId, agent.userId)));
      const error = await agent.refused('place_order', { confirmation_id: quote.confirmation_id });
      expect(error.code).toBe('ALLERGEN_CONFLICT');
      expect(await count(agent)).toBe(0);
    });

    it('a large order needs both confirmations, and neither can be skipped', async () => {
      const agent = await newAgent();
      await add(agent, 20, bigDish().dish.id);
      const quote = await preview(agent);
      expect(quote.total).toBeGreaterThan(2000);
      expect(quote.requires_reconfirm).toBe(true);
      expect(quote.reconfirm_reasons).toContain('ABOVE_2000');
      expect(quote.next_step).toContain('RECONFIRM_REQUIRED');

      const first = await place(agent, quote.confirmation_id);
      expect(first.status).toBe('RECONFIRM_REQUIRED');
      expect(first.confirmation_id).not.toBe(quote.confirmation_id);
      expect(first.message).toContain('Nothing has been ordered yet');
      expect(await count(agent)).toBe(0);

      // The first id is spent: replaying it is not a second yes.
      const error = await agent.refused('place_order', { confirmation_id: quote.confirmation_id });
      expect(error.code).toBe('CONFIRMATION_ALREADY_USED');
      expect(await count(agent)).toBe(0);

      const second = await place(agent, first.confirmation_id!);
      expect(second.status).toBe('PLACED');
      expect(await count(agent)).toBe(1);
      expect(await auditKinds(world.db, agent.userId)).toContain('HIGH_VALUE_RECONFIRM');
    });

    it('a fresh preview of a large order starts again at the first confirmation', async () => {
      const agent = await newAgent();
      await add(agent, 20, bigDish().dish.id);
      const first = await place(agent, (await preview(agent)).confirmation_id);
      const again = await preview(agent);
      const error = await agent.refused('place_order', { confirmation_id: first.confirmation_id! });
      expect(error.code).toBe('CONFIRMATION_EXPIRED');
      expect((await place(agent, again.confirmation_id)).status).toBe('RECONFIRM_REQUIRED');
      expect(await count(agent)).toBe(0);
    });
  });

  describe('errors have codes', () => {
    let agent: Agent;
    beforeAll(async () => {
      agent = await newAgent();
    });

    it.each([
      ['add_to_cart', { dish_id: 'D9999999' }, 'DISH_NOT_FOUND'],
      ['add_to_cart', { dish_id: 'D0001', quantity: 'two' }, 'VALIDATION_ERROR'],
      ['add_to_cart', {}, 'VALIDATION_ERROR'],
      ['add_to_cart', { dish_id: 'D\u0000' }, 'VALIDATION_ERROR'],
      ['get_menu', { restaurant_id: 'R999' }, 'RESTAURANT_NOT_FOUND'],
      ['preview_order', {}, 'CART_EMPTY'],
      // A limit in the wrong place must not be dropped and read as met.
      ['preview_order', { max_total: 100 }, 'VALIDATION_ERROR'],
      ['preview_order', { constraints: { max_price: 100 } }, 'VALIDATION_ERROR'],
      ['place_order', { confirmation_id: 'cnf_x', confirmed: true }, 'VALIDATION_ERROR'],
      ['search_restaurants', { exclude_allergens: ['kryptonite'] }, 'UNKNOWN_ALLERGEN'],
      ['track_order', {}, 'ORDER_NOT_FOUND'],
      ['cancel_order', { order_id: 'ord_nope' }, 'ORDER_NOT_FOUND'],
    ] as const)('%s %j gives %s', async (name, args, code) => {
      expect((await agent.refused(name, args)).code).toBe(code);
    });

    it('for a tool that does not exist', async () => {
      const result = await agent.client.callTool({ name: 'set_price', arguments: {} });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain('UNKNOWN_TOOL');
    });

    it('for a caller with no profile', async () => {
      const bare = await newAgent();
      await world.db.delete(profiles).where(eq(profiles.userId, bare.userId));
      expect((await bare.refused('search_restaurants')).code).toBe('PROFILE_REQUIRED');
    });
  });

  it('keeps callers apart when their requests run together', async () => {
    const [alice, bob] = [await newAgent(), await newAgent()];
    await add(alice);
    const carts = await Promise.all(
      [alice, bob, alice, bob].map((a) => a.ok<CartView>('view_cart')),
    );
    expect(carts.map((c) => c.items.length)).toEqual([1, 0, 1, 0]);
  });

  it('serves a client that never lists the tools first', async () => {
    const client = new Client({ name: 'blunt', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${await world.baseUrl()}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${await evalToken(world, PROFILE)}` } },
      }),
    );
    const result = await client.callTool({ name: 'view_cart' });
    expect(result.isError).toBeFalsy();
    await client.close();
  });
});
