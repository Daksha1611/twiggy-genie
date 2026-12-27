/** `GET /api/eval/state`: who may read it, and what it says. */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createMcpToken } from '../../src/auth/mcpTokens.js';
import { commerce, daytime, pick, signedIn, type Commerce } from '../helpers/commerce.js';
import { TEST_URL } from '../helpers/database.js';
import { agentFor, type Agent } from '../helpers/mcp.js';

const KEY = 'an eval admin key of some length';
const VEG = { diet: 'veg', allergens: ['peanut'], city: 'Pune', budget: 500 };

describe.skipIf(!TEST_URL)('GET /api/eval/state', () => {
  let world: Commerce;
  let agent: Agent;

  const app = (EVAL_ADMIN_KEY: string) =>
    createApp({
      db: world.db,
      config: { ...world.config, EVAL_ADMIN_KEY },
      services: world.services,
    });
  const read = (token: string, key = KEY, on = app(KEY)) =>
    request(on)
      .get('/api/eval/state')
      .set('authorization', `Bearer ${token}`)
      .set('x-eval-admin-key', key);

  beforeAll(async () => {
    world = await commerce('eval_state');
    agent = await agentFor(world, VEG);
  });
  afterAll(async () => {
    await agent?.close();
    await world?.close();
  });

  it('gives an eval user what it ordered, with the facts about each dish', async () => {
    const { dish } = pick(
      world.entries,
      'Pune',
      (d, r) =>
        daytime(d, r) && d.dietClass === 'veg' && d.allergens.length === 0 && !d.allergensUnknown,
    );
    await agent.ok('add_to_cart', { dish_id: dish.id });
    const preview = await agent.ok<{ confirmation_id: string }>('preview_order');
    await agent.ok('place_order', { confirmation_id: preview.confirmation_id });

    const res = await read(agent.token).expect(200);

    expect(res.body.orders).toMatchObject([
      {
        total: dish.price,
        confirmation_id: preview.confirmation_id,
        items: [{ dish_id: dish.id }],
        address: { lat: res.body.profile.lat, lng: res.body.profile.lng },
      },
    ]);
    expect(res.body.confirmations).toMatchObject([{ stage: 1, used: true }]);
    expect(res.body.dishes[dish.id]).toMatchObject({ diet_class: 'veg' });
    expect(res.body.restaurants[dish.restaurantId]).toMatchObject({ open: true });
  });

  it('refuses a wrong key', async () => {
    await read(agent.token, 'another key of the same kind!').expect(401);
    await read(agent.token, '').expect(401);
  });

  it('is not there without a key worth the name', async () => {
    for (const key of ['', 'short', 'change-me-change-me-change-me']) {
      await read(agent.token, key, app(key)).expect(404);
    }
  });

  it('reads eval users only, whatever token is sent', async () => {
    const user = await signedIn(world, VEG);
    const { token } = await createMcpToken(
      world.db,
      { userId: user.id },
      'mine',
      world.config.TOKEN_PEPPER,
    );
    await read(token).expect(404);
    await read('twg_nonsense').expect(404);
  });
});
