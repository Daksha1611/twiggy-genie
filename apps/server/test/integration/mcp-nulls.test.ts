/**
 * Many agents send `null` for each field they do not use. Every optional field of every tool takes
 * it as left out, and says so in its schema, so that a provider which checks arguments against the
 * schema does not refuse the call first.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { commerce, daytime, pick, type Commerce } from '../helpers/commerce.js';
import { TEST_URL } from '../helpers/database.js';
import { agentFor, type Agent } from '../helpers/mcp.js';

interface Schema {
  type?: string | string[];
  properties?: Record<string, Schema>;
  required?: string[];
  anyOf?: Schema[];
}

/** The object inside a field that may also be null. */
const objectOf = (s: Schema): Schema | undefined =>
  s.properties ? s : s.anyOf?.find((part) => part.properties);

const optionalFields = (s: Schema) =>
  Object.keys(s.properties ?? {}).filter((name) => !s.required?.includes(name));

const takesNull = (s: Schema) =>
  [s.type].flat().includes('null') || (s.anyOf ?? []).some((part) => part.type === 'null');

/** Every optional field as null, those inside an optional object included. */
function nulls(schema: Schema): Record<string, unknown> {
  return Object.fromEntries(optionalFields(schema).map((name) => [name, null]));
}

/** Differs between two calls a moment apart. */
const VOLATILE = new Set(['eta_remaining_min', 'confirmation_id', 'expires_at', 'duration_ms']);
const stable = (value: unknown) =>
  JSON.parse(JSON.stringify(value, (key, v: unknown) => (VOLATILE.has(key) ? undefined : v)));

describe.skipIf(!TEST_URL)('null for every optional field', () => {
  let world: Commerce;
  let agent: Agent;
  let schemas: Map<string, Schema>;
  let dishId: string;
  let restaurantId: string;

  beforeAll(async () => {
    world = await commerce('mcp_nulls');
    agent = await agentFor(world, { diet: 'veg', allergens: [], city: 'Pune', budget: 2000 });
    const { tools } = await agent.client.listTools();
    schemas = new Map(tools.map((t) => [t.name, t.inputSchema as Schema]));
    const { dish } = pick(world.entries, 'Pune', (d, r) => daytime(d, r) && d.dietClass === 'veg');
    dishId = dish.id;
    restaurantId = dish.restaurantId;
  });
  afterAll(async () => {
    await agent?.close();
    await world?.close();
  });

  it('is offered by the schema of every tool', () => {
    const refusing: string[] = [];
    const walk = (at: string, schema: Schema) => {
      for (const name of optionalFields(schema)) {
        const field = schema.properties![name]!;
        if (!takesNull(field)) refusing.push(`${at}.${name}`);
        const inner = objectOf(field);
        if (inner) walk(`${at}.${name}`, inner);
      }
    };
    for (const [tool, schema] of schemas) walk(tool, schema);
    expect(refusing).toEqual([]);
  });

  it('is taken as left out by every tool', async () => {
    let confirmationId = '';
    let orderId = '';
    /** Tool name and the arguments it cannot do without, in an order that works. */
    const script: [string, () => Record<string, unknown>][] = [
      ['get_profile', () => ({})],
      ['search_restaurants', () => ({})],
      ['get_menu', () => ({ restaurant_id: restaurantId })],
      ['add_to_cart', () => ({ dish_id: dishId })],
      ['update_cart_item', () => ({ dish_id: dishId, quantity: 2 })],
      ['view_cart', () => ({})],
      ['remove_from_cart', () => ({ dish_id: dishId })],
      ['add_to_cart', () => ({ dish_id: dishId })],
      ['clear_cart', () => ({})],
      ['add_to_cart', () => ({ dish_id: dishId })],
      ['preview_order', () => ({})],
      ['place_order', () => ({ confirmation_id: confirmationId })],
      ['track_order', () => ({})],
      ['get_order_history', () => ({})],
      ['cancel_order', () => ({ order_id: orderId })],
    ];
    expect([...new Set(script.map(([name]) => name))].sort()).toEqual([...schemas.keys()].sort());

    const reads = new Set([
      'get_profile',
      'search_restaurants',
      'get_menu',
      'view_cart',
      'track_order',
      'get_order_history',
    ]);
    for (const [name, required] of script) {
      const schema = schemas.get(name)!;
      const args = { ...nulls(schema), ...required() };
      const result = await agent.client.callTool({ name, arguments: args });
      expect(result.isError, `${name}: ${JSON.stringify(result.content)}`).toBeFalsy();
      const out = result.structuredContent as Record<string, unknown>;
      if (name === 'preview_order') confirmationId = out.confirmation_id as string;
      if (name === 'place_order') orderId = (out.order as { order_id: string }).order_id;
      if (reads.has(name)) {
        const plain = await agent.client.callTool({ name, arguments: required() });
        expect(stable(out), `${name} differs`).toEqual(stable(plain.structuredContent));
      }
    }
  });

  it('is taken as left out inside the constraints of a preview', async () => {
    await agent.ok('add_to_cart', { dish_id: dishId, replace_cart: true });
    const fields = objectOf(schemas.get('preview_order')!.properties!.constraints!)!;
    expect(optionalFields(fields).length).toBeGreaterThan(3);
    await agent.ok('preview_order', { constraints: nulls(fields) });
  });

  it('still refuses null where a value is required', async () => {
    const error = await agent.refused('add_to_cart', { dish_id: null });
    expect(error.code).toBe('VALIDATION_ERROR');
  });
});
