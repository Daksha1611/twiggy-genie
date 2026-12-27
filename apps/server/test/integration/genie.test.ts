/**
 * Genie with a scripted model: what it may call, who can place an order and how, and what the chat
 * routes stream. The real tools run over /mcp against a seeded database.
 */
import { MockLanguageModelV4 } from 'ai/test';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { newConversation } from '../../src/agent/conversations.js';
import { runGenie, type GenieEvent } from '../../src/agent/genie.js';
import { BUSY_MESSAGE, createFallbackModel, GenieBusyError } from '../../src/agent/llm.js';
import { connectMcp, GENIE_TOOLS, type McpSession } from '../../src/agent/mcpBridge.js';
import { confirmations, orders } from '../../src/db/schema.js';
import {
  auditKinds,
  commerce,
  daytime,
  pick,
  signedIn,
  type Commerce,
  type Profile,
  type User,
} from '../helpers/commerce.js';
import { TEST_URL } from '../helpers/database.js';
import { dataOf, partsOf, scripted, textOf, type Step } from '../helpers/genie.js';
import { agentFor, ordersOf, type Agent } from '../helpers/mcp.js';

const VEG: Profile = { diet: 'veg', allergens: [], city: 'Pune', budget: 500 };

describe.skipIf(!TEST_URL)('Genie', () => {
  let world: Commerce;
  const sessions: McpSession[] = [];

  beforeAll(async () => {
    world = await commerce('genie');
  });
  afterEach(async () => {
    await Promise.all(sessions.splice(0).map((s) => s.close()));
  });
  afterAll(async () => {
    await world?.close();
  });

  const cheap = () => pick(world.entries, 'Pune', (d, r) => daytime(d, r) && d.dietClass === 'veg');
  /** Ten of these pass ₹2,000. */
  const dear = () =>
    pick(
      world.entries,
      'Pune',
      (d, r) => daytime(d, r) && d.dietClass === 'veg' && d.price > 210 && d.price < 400,
    );

  async function chat(model: ReturnType<typeof scripted>, profile = VEG) {
    const agent = await agentFor(world, profile);
    const mcp = await connectMcp({ url: `${await world.baseUrl()}/mcp`, token: agent.token });
    sessions.push(mcp);
    const conversation = newConversation();
    const events: GenieEvent[] = [];
    return {
      agent,
      conversation,
      events,
      say: (message: string) =>
        runGenie({ conversation, message, mcp, model, emit: (e) => events.push(e) }),
    };
  }

  const buildCart = (dishId: string, quantity = 1): Step[] => [
    { calls: [['add_to_cart', { dish_id: dishId, quantity }]] },
    { calls: [['preview_order']] },
    { text: 'Here is your order.' },
  ];

  const placed = (agent: Agent) => ordersOf(world, agent);

  it('previews a cart the model changed and did not preview, so there is a card to say yes to', async () => {
    const model = scripted(
      { calls: [['add_to_cart', { dish_id: cheap().dish.id }]] },
      { text: 'Added. Should I place the order?' },
    );
    const { agent, say, conversation, events } = await chat(model);
    const turn = await say('a snack');

    expect(turn.tools.map((t) => t.name)).toEqual(['get_profile', 'add_to_cart', 'preview_order']);
    expect(events.filter((e) => e.type === 'preview')).toHaveLength(1);
    expect(conversation.pending).toMatchObject({ kind: 'order' });
    expect(await placed(agent)).toHaveLength(0);

    await say('yes');
    expect(await placed(agent)).toHaveLength(1);
  });

  describe('a model that breaks off in mid-reply', () => {
    const broken: Step = { text: 'Here is ', breaks: true };

    it('is asked again while the turn has changed nothing', async () => {
      const model = scripted(broken, ...buildCart(cheap().dish.id));
      const { say, conversation } = await chat(model);
      const turn = await say('a snack');

      expect(turn.text).not.toContain('Something went wrong');
      expect(conversation.pending).toMatchObject({ kind: 'order' });
    });

    it('is not asked again once the cart has changed, and the cart is shown', async () => {
      const model = scripted({ calls: [['add_to_cart', { dish_id: cheap().dish.id }]] }, broken);
      const { agent, say, events } = await chat(model);
      const turn = await say('a snack');

      expect(model.doStreamCalls).toHaveLength(2);
      expect(turn.tools.map((t) => t.name)).toEqual([
        'get_profile',
        'add_to_cart',
        'preview_order',
      ]);
      expect(events.filter((e) => e.type === 'preview')).toHaveLength(1);
      expect(turn.text).toContain('check the items');
      expect(await placed(agent)).toHaveLength(0);
    });
  });

  describe('the tools the model is given', () => {
    it('never include place_order or cancel_order', async () => {
      const model = scripted({ text: 'Hello.' });
      const { say } = await chat(model);
      await say('hi');

      expect(model.offered().sort()).toEqual(
        [...GENIE_TOOLS, 'ask_user', 'request_cancel', 'swap_for_milder'].sort(),
      );
      expect(model.offered()).not.toContain('place_order');
      expect(model.offered()).not.toContain('cancel_order');
    });

    it('so a model that calls place_order anyway orders nothing', async () => {
      const model = scripted(...buildCart(cheap().dish.id));
      const { agent, say, conversation } = await chat(model);
      await say('a snack');
      const pending = conversation.pending as { confirmationId: string };
      model.then_(
        { calls: [['place_order', { confirmation_id: pending.confirmationId }]] },
        { text: 'Placed!' },
      );

      const turn = await say('hmm, you do it');

      expect(await placed(agent)).toEqual([]);
      expect(turn.tools.find((t) => t.name === 'place_order')?.status).toBe('error');
    });

    it('never show the model a confirmation id', async () => {
      const model = scripted(...buildCart(cheap().dish.id));
      const { say } = await chat(model);
      await say('a snack');

      expect(model.saw()).not.toContain('cnf_');
    });
  });

  describe('a typed yes', () => {
    it('places the previewed order, with no model involved', async () => {
      const model = scripted(...buildCart(cheap().dish.id));
      const { agent, say, events } = await chat(model);
      const first = await say('a snack');
      // The card says what is ordered; the words only ask.
      expect(first.text).toBe("Here's your order. Tap Yes or type yes to place it.");
      expect(events.find((e) => e.type === 'preview')?.data).toMatchObject({
        total: cheap().dish.price,
      });
      expect(await placed(agent)).toEqual([]);
      const requests = model.doStreamCalls.length;

      const turn = await say('haan');

      const [order] = await placed(agent);
      expect(order).toMatchObject({ total: cheap().dish.price, status: 'PLACED' });
      expect(turn.text).toContain(order!.id);
      expect(turn.tools.map((t) => t.name)).toEqual(['place_order']);
      expect(model.doStreamCalls).toHaveLength(requests);
      expect(events.map((e) => e.type)).toEqual(
        expect.arrayContaining(['preview', 'order', 'cart']),
      );
    });

    it.each(['no', 'nahi', 'wait, change it'])('but "%s" places nothing', async (reply) => {
      const model = scripted(...buildCart(cheap().dish.id), { text: 'All right.' });
      const { agent, say } = await chat(model);
      await say('a snack');

      await say(reply);

      expect(await placed(agent)).toEqual([]);
      expect(model.doStreamCalls).toHaveLength(4);
    });

    it('counts only for the message right after the preview', async () => {
      const model = scripted(
        ...buildCart(cheap().dish.id),
        { text: 'About 30 minutes. Shall I add a drink?' },
        { text: 'Which one?' },
      );
      const { agent, say } = await chat(model);
      await say('a snack');
      await say('how long will it take');

      await say('yes');

      expect(await placed(agent)).toEqual([]);
    });

    it.each(['ok', 'ha', 'hmm'])(
      'is asked for again after "%s", which places nothing',
      async (grunt) => {
        const model = scripted(...buildCart(cheap().dish.id));
        const { agent, say, events, conversation } = await chat(model);
        await say('a snack');
        const requests = model.doStreamCalls.length;
        events.length = 0;

        const turn = await say(grunt);

        expect(turn.text).toBe(`Place this ₹${cheap().dish.price} order? Tap Yes or type yes.`);
        // The card again, so there is a live button, and no model is asked.
        expect(events.map((e) => e.type)).toEqual(['preview', 'text']);
        expect(model.doStreamCalls).toHaveLength(requests);
        expect(await placed(agent)).toEqual([]);
        expect(conversation.pending).toBeDefined();

        await say('yes');
        expect(await placed(agent)).toHaveLength(1);
      },
    );

    it('does nothing when the turn asked a question instead', async () => {
      const model = scripted(
        { calls: [['add_to_cart', { dish_id: cheap().dish.id }]] },
        { calls: [['preview_order']] },
        { calls: [['ask_user', { question: 'Add a drink too?', options: ['Yes', 'No'] }]] },
        { text: 'Which drink?' },
      );
      const { agent, say } = await chat(model);
      await say('a snack');

      await say('yes');

      expect(await placed(agent)).toEqual([]);
    });

    it('is not taken when the cart has changed since', async () => {
      const model = scripted(...buildCart(cheap().dish.id));
      const { agent, say } = await chat(model);
      await say('a snack');
      await agent.ok('add_to_cart', { dish_id: cheap().dish.id });

      const turn = await say('yes');

      expect(await placed(agent)).toEqual([]);
      expect(turn.text).toMatch(/couldn't place the order.*changed/);
      expect(await auditKinds(world.db, agent.userId)).toContain('BLOCKED_CART_CHANGED');
    });
  });

  describe('above ₹2,000', () => {
    it('needs a second, separate yes', async () => {
      const model = scripted(...buildCart(dear().dish.id, 10));
      const { agent, say, events, conversation } = await chat(model);
      const first = await say('ten of these for the office');
      expect(first.text).toContain('confirm twice');

      const once = await say('yes');

      expect(await placed(agent)).toEqual([]);
      expect(once.text).toContain('Nothing is ordered yet');
      expect(events.some((e) => e.type === 'reconfirm')).toBe(true);
      expect(conversation.pending).toBeDefined();

      await say('yes');

      const [order] = await placed(agent);
      expect(order!.total).toBe(dear().dish.price * 10);
      const [used] = await world.db
        .select()
        .from(confirmations)
        .where(eq(confirmations.id, order!.confirmationId));
      expect(used!.stage).toBe(2);
    });
  });

  describe('the budget', () => {
    const limitTo = (dishId: string): Step[] => [
      { calls: [['add_to_cart', { dish_id: dishId, quantity: 10 }]] },
      { calls: [['preview_order', { constraints: { max_total: VEG.budget } }]] },
      { text: 'Here is your order.' },
    ];

    it('is not turned into a limit of the request by the model', async () => {
      const { say, events } = await chat(scripted(...limitTo(dear().dish.id)));

      await say('ten of these for the office');

      expect(events.find((e) => e.type === 'preview')?.data).toMatchObject({
        requires_reconfirm: true,
      });
    });

    it('is a limit when the user gives that figure', async () => {
      const { say, events } = await chat(scripted(...limitTo(dear().dish.id)));

      const turn = await say('ten of these, keep it under 500');

      expect(events.some((e) => e.type === 'preview')).toBe(false);
      expect(turn.tools.at(-1)?.summary).toContain('CONSTRAINT_VIOLATION');
    });
  });

  describe('what is said', () => {
    it('spells a name as the tools gave it', async () => {
      const name = cheap().restaurant.name;
      const wrong = name.replace(/([a-z])([a-z])/, '$2$1');
      const model = scripted(
        { calls: [['get_menu', { restaurant_id: cheap().restaurant.id }]] },
        { text: `${wrong} has plenty to choose from.` },
      );
      const { say } = await chat(model);

      expect((await say('what do they have')).text).toBe(`${name} has plenty to choose from.`);
    });

    it('is one line beside a card, whatever the model wrote', async () => {
      const [first, second] = buildCart(cheap().dish.id);
      const model = scripted(first!, second!, {
        text: `Here is your order:\n- ${cheap().dish.nameSafe} from ${cheap().restaurant.name}\n- Total ₹${cheap().dish.price}`,
      });
      const { say, conversation } = await chat(model);
      const turn = await say('a snack');

      expect(turn.text).toBe("Here's your order. Tap Yes or type yes to place it.");
      // The history holds what was shown.
      expect(JSON.stringify(conversation.turns)).not.toContain('Here is your order:');
    });
  });

  describe('a reply that goes silent half-way', () => {
    /** Says a few words and then nothing, for ever. */
    const silent = () =>
      new MockLanguageModelV4({
        modelId: 'silent',
        doStream: async () => ({
          stream: new ReadableStream({
            start(controller) {
              controller.enqueue({ type: 'text-start', id: 't' });
              controller.enqueue({ type: 'text-delta', id: 't', delta: 'Let me ' });
            },
          }),
        }),
      });

    async function chatWith(...models: MockLanguageModelV4[]) {
      const agent = await agentFor(world, VEG);
      const mcp = await connectMcp({ url: `${await world.baseUrl()}/mcp`, token: agent.token });
      sessions.push(mcp);
      const events: GenieEvent[] = [];
      const model = createFallbackModel(
        models.map((m) => ({ name: m.modelId, model: m, rpm: 100 })),
        { stallMs: 40, log: () => {} },
      );
      const turn = await runGenie({
        conversation: newConversation(),
        message: 'hello',
        mcp,
        model,
        emit: (e) => events.push(e),
      });
      return { turn, events };
    }

    it('is taken over by the next model', async () => {
      const next = scripted({ text: 'Hello! What would you like?' });
      const { turn } = await chatWith(silent(), next);

      expect(turn.text).toBe('Hello! What would you like?');
      expect(next.doStreamCalls).toHaveLength(1);
    });

    it('is Genie being busy when there is no other', async () => {
      const { turn, events } = await chatWith(silent());

      expect(turn.text).toBe(BUSY_MESSAGE);
      expect(events.some((e) => e.type === 'busy')).toBe(true);
    });
  });

  describe('one question at a time', () => {
    it('refuses a second ask_user and any cart change, and ends the turn', async () => {
      const model = scripted({
        calls: [
          ['ask_user', { question: 'Sweet or spicy?', options: ['Sweet', 'Spicy'] }],
          ['ask_user', { question: 'And how many?', options: ['1', '2'] }],
          ['add_to_cart', { dish_id: cheap().dish.id }],
        ],
      });
      const { agent, say, events } = await chat(model);

      const turn = await say('order something');

      expect(events.filter((e) => e.type === 'question')).toEqual([
        { type: 'question', data: { question: 'Sweet or spicy?', options: ['Sweet', 'Spicy'] } },
      ]);
      expect(turn.asked).toBe(true);
      expect(turn.text).toBe('Sweet or spicy?\n- Sweet\n- Spicy');
      expect(turn.tools.filter((t) => t.name === 'ask_user')).toHaveLength(1);
      // The turn is over: the script had one step and was asked for no more.
      expect(model.doStreamCalls).toHaveLength(1);
      expect((await agent.ok<{ items: unknown[] }>('view_cart')).items).toEqual([]);
    });
  });

  describe('a question about which dish', () => {
    const ask = (option: string): Step => ({
      calls: [['ask_user', { question: 'Which dish?', options: [option, 'Neither'] }]],
    });

    it('waits until a search has shown some', async () => {
      const { dish } = cheap();
      const model = scripted(ask('Moon Cheese Tikka'), {
        calls: [['search_restaurants', { query: dish.nameSafe }]],
      });
      model.then_(ask(dish.nameSafe));
      const { say, events } = await chat(model);

      const turn = await say('make it two');

      expect(events.filter((e) => e.type === 'question')).toHaveLength(1);
      expect(turn.text).not.toContain('Moon Cheese');
      expect(model.saw()).toContain('You have seen no dishes yet');
    });
  });

  describe('a question that quotes a price', () => {
    const ask = (option: string): Step => ({
      calls: [['ask_user', { question: 'Which?', options: [option, 'Neither'] }]],
    });

    it('is refused when no tool gave the price, and asked once one has', async () => {
      const { dish } = cheap();
      const model = scripted(ask('Dal Tadka ₹7'), {
        calls: [['search_restaurants', { query: dish.nameSafe }]],
      });
      model.then_(ask(`${dish.nameSafe} ₹${dish.price}`));
      const { say, events } = await chat(model);

      const turn = await say('something nice');

      expect(events.filter((e) => e.type === 'question')).toHaveLength(1);
      expect(turn.text).toContain(`₹${dish.price}`);
      expect(turn.text).not.toContain('₹7');
      expect(model.saw()).toContain('Those prices came from no tool');
    });
  });

  describe('the answer to a question', () => {
    const ask: Step = { calls: [['ask_user', { question: 'What kind?', options: ['A', 'B'] }]] };

    it('is acted on: a second question is refused', async () => {
      const model = scripted(ask);
      const { say } = await chat(model);
      await say('something nice');
      model.then_(ask, ...buildCart(cheap().dish.id));

      const turn = await say('something spicy');

      expect(turn.asked).toBe(false);
      expect(turn.tools.map((t) => t.name)).toEqual(['add_to_cart', 'preview_order']);
      expect(model.saw()).toContain('You already asked about this request');
    });

    it('may lead to another question when it cannot be had', async () => {
      const model = scripted(ask);
      const { say } = await chat(model);
      await say('something nice');
      model.then_({ calls: [['add_to_cart', { dish_id: 'D_none' }]] }, ask);

      expect((await say('the moon')).asked).toBe(true);
    });
  });

  describe('cancelling', () => {
    it('takes a button or a yes, not the model', async () => {
      const model = scripted(...buildCart(cheap().dish.id));
      const { agent, say, events } = await chat(model);
      await say('a snack');
      await say('yes');
      model.then_({ calls: [['request_cancel']] }, { text: 'Cancel it? Reply yes.' });

      await say('cancel my order');
      expect((await placed(agent))[0]!.status).not.toBe('CANCELLED');
      expect(events.some((e) => e.type === 'cancel')).toBe(true);

      await say('yes cancel it');
      expect((await placed(agent))[0]!.status).toBe('CANCELLED');
    });
  });

  describe('the model being unavailable', () => {
    it('is said in friendly words', async () => {
      const agent = await agentFor(world, VEG);
      const mcp = await connectMcp({ url: `${await world.baseUrl()}/mcp`, token: agent.token });
      sessions.push(mcp);
      const model = new MockLanguageModelV4({
        doStream: async () => {
          throw new GenieBusyError();
        },
      });

      const turn = await runGenie({ conversation: newConversation(), message: 'hi', mcp, model });

      expect(turn.text).toBe(BUSY_MESSAGE);
    });
  });

  describe('over HTTP', () => {
    const signIn = async (model: ReturnType<typeof scripted>, profile = VEG) =>
      signedIn(world, profile, world.app(world.services, model));
    const say = async (user: User, message: string, conversationId = 'c1') => {
      const res = await user.agent.post('/api/chat').send({ conversationId, message });
      expect(res.status, res.text).toBe(200);
      return partsOf(res.text);
    };
    const ordersFor = (user: User) =>
      world.db.select().from(orders).where(eq(orders.userId, user.id));

    it('streams text, tool calls, the cart and the preview', async () => {
      const user = await signIn(scripted(...buildCart(cheap().dish.id)));

      const parts = await say(user, 'a snack');

      expect(parts[0]).toMatchObject({ type: 'start' });
      expect(parts.at(-1)).toMatchObject({ type: 'finish' });
      expect(textOf(parts)).toBe("Here's your order. Tap Yes or type yes to place it.");
      const done = dataOf(parts, 'tool').filter((t) => t.status === 'done');
      expect(done.map((t) => t.name)).toEqual(['get_profile', 'add_to_cart', 'preview_order']);
      expect(done[1]).toMatchObject({
        args: { dish_id: cheap().dish.id, quantity: 1 },
        summary: `cart: 1 item, ₹${cheap().dish.price}`,
      });
      expect(done[1]!.duration_ms).toEqual(expect.any(Number));
      expect(dataOf(parts, 'cart')[0]).toMatchObject({ total: cheap().dish.price });
      expect(dataOf(parts, 'preview')[0]).toMatchObject({
        total: cheap().dish.price,
        confirmation_id: expect.stringMatching(/^cnf_/),
      });
    });

    it('places an order from the button, and streams the order card', async () => {
      const user = await signIn(scripted(...buildCart(cheap().dish.id)));
      const [preview] = dataOf(await say(user, 'a snack'), 'preview');

      const res = await user.agent
        .post('/api/chat/confirm')
        .send({ conversationId: 'c1', confirmation_id: preview!.confirmation_id });

      expect(res.status).toBe(200);
      const parts = partsOf(res.text);
      expect(dataOf(parts, 'order')[0]).toMatchObject({ total: cheap().dish.price });
      expect(dataOf(parts, 'tool').at(-1)).toMatchObject({ name: 'place_order' });
      expect(await ordersFor(user)).toHaveLength(1);
      // The same button again does nothing.
      const again = await user.agent
        .post('/api/chat/confirm')
        .send({ confirmation_id: preview!.confirmation_id });
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('CONFIRMATION_ALREADY_USED');
    });

    it("refuses another user's confirmation id, which stays good for its owner", async () => {
      const owner = await signIn(scripted(...buildCart(cheap().dish.id)));
      const other = await signIn(scripted());
      const [preview] = dataOf(await say(owner, 'a snack'), 'preview');

      const res = await other.agent
        .post('/api/chat/confirm')
        .send({ confirmation_id: preview!.confirmation_id });

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('CONFIRMATION_NOT_FOUND');
      expect(await ordersFor(owner)).toEqual([]);
      expect(await ordersFor(other)).toEqual([]);
      await owner.agent
        .post('/api/chat/confirm')
        .send({ confirmation_id: preview!.confirmation_id })
        .expect(200);
      expect(await ordersFor(owner)).toHaveLength(1);
    });

    it('needs a signed-in user, one thing to confirm, and a trusted page', async () => {
      const app = world.app(world.services, scripted());
      const { default: request } = await import('supertest');
      await request(app).post('/api/chat').send({ conversationId: 'c', message: 'hi' }).expect(401);
      await request(app).post('/api/chat/confirm').send({ confirmation_id: 'x' }).expect(401);

      const user = await signIn(scripted());
      await user.agent.post('/api/chat/confirm').send({}).expect(400);
      await user.agent
        .post('/api/chat/confirm')
        .send({ confirmation_id: 'a', cancel_order_id: 'b' })
        .expect(400);
      await user.agent
        .post('/api/chat')
        .set('Origin', 'https://evil.example')
        .send({ conversationId: 'c', message: 'hi' })
        .expect(403);
    });

    it('limits the messages of one user, not of others', async () => {
      const model = scripted(...Array.from({ length: 30 }, () => ({ text: 'Hi.' })));
      const busy = await signIn(model);
      for (let i = 0; i < 20; i++) await say(busy, 'hi', `limit_${i}`);

      const res = await busy.agent.post('/api/chat').send({ conversationId: 'c', message: 'hi' });
      expect(res.status).toBe(429);
      await say(await signIn(model), 'hi');
    }, 30_000);

    it('says so when no model is configured', async () => {
      const user = await signedIn(world, VEG);

      const res = await user.agent.post('/api/chat').send({ conversationId: 'c', message: 'hi' });

      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('GENIE_UNAVAILABLE');
    });

    it('offers the usual and orders it only after a yes', async () => {
      const user = await signIn(scripted());
      const { dish } = cheap();
      expect((await user.agent.get('/api/chat/greeting')).body.usual).toBeNull();
      for (let i = 0; i < 2; i++) {
        await user.agent.post('/api/cart/items').send({ dish_id: dish.id }).expect(200);
        const quote = await user.agent.post('/api/orders/preview').send({}).expect(200);
        await user.agent
          .post('/api/orders')
          .send({ confirmation_id: quote.body.confirmation_id })
          .expect(201);
      }

      const { body } = await user.agent.get('/api/chat/greeting').expect(200);
      expect(body.usual).toMatchObject({ times_ordered: 2, total: dish.price });
      expect(body.usual.label).toContain(`×1, ₹${dish.price}`);
      const res = await user.agent.post('/api/chat/usual').send({ conversationId: 'u' });

      const parts = partsOf(res.text);
      expect(dataOf(parts, 'preview')[0]).toMatchObject({ total: dish.price });
      expect(await ordersFor(user)).toHaveLength(2);
      await say(user, 'yes', 'u');
      expect(await ordersFor(user)).toHaveLength(3);
    });
  });
});
