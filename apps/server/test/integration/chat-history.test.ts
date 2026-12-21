/** Chats are in the database: they outlive the server process, and stay their owner's. */
import type { ChatHistory } from '@twiggy/shared';
import type { ModelMessage } from 'ai';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HISTORY_TURNS, historyFor } from '../../src/agent/genie.js';
import {
  commerce,
  daytime,
  pick,
  signedIn,
  type Commerce,
  type User,
} from '../helpers/commerce.js';
import { TEST_URL } from '../helpers/database.js';
import { dataOf, partsOf, scripted, textOf } from '../helpers/genie.js';

describe('the past the model is sent', () => {
  const turn = (n: number): ModelMessage[] => [
    { role: 'user', content: `message ${n}` },
    {
      role: 'assistant',
      content: [{ type: 'tool-call', toolCallId: `c${n}`, toolName: 'view_cart', input: {} }],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: `c${n}`,
          toolName: 'view_cart',
          output: { type: 'json', value: { total: n } },
        },
      ],
    },
    { role: 'assistant', content: `answer ${n}` },
  ];

  it('is the last few turns, with tool calls for the newest only', () => {
    const turns = Array.from({ length: HISTORY_TURNS + 2 }, (_, n) => turn(n));
    const sent = historyFor(turns);

    expect(sent.filter((m) => m.role === 'user').map((m) => m.content)).toEqual(
      Array.from({ length: HISTORY_TURNS }, (_, n) => `message ${n + 2}`),
    );
    expect(sent.filter((m) => m.role === 'tool')).toHaveLength(1);
    expect(sent.slice(-4)).toEqual(turn(HISTORY_TURNS + 1));
    expect(sent.slice(0, 2)).toEqual([turn(2)[0], { role: 'assistant', content: 'answer 2' }]);
  });
});

describe.skipIf(!TEST_URL)('a chat', () => {
  let world: Commerce;

  beforeAll(async () => {
    world = await commerce('history');
  }, 60_000);
  afterAll(async () => {
    await world?.close();
  });

  const profile = { diet: 'veg', allergens: [], city: 'Pune', budget: 1000 };
  const dish = () =>
    pick(world.entries, 'Pune', (d, r) => daytime(d, r) && d.dietClass === 'veg').dish;

  /** A request through a server started just now, which remembers nothing by itself. */
  async function send(user: User, message: string, id = 'c1') {
    const res = await user.agent.post('/api/chat').send({ conversationId: id, message });
    expect(res.status).toBe(200);
    return partsOf(res.text);
  }
  /** A new user, on a server of their own. */
  const newUser = (model: ReturnType<typeof scripted>) =>
    signedIn(world, profile, world.app(world.services, model));
  /** The same user once that server has gone and another has started. */
  async function afterRestart(user: User, model: ReturnType<typeof scripted>): Promise<User> {
    const agent = request.agent(world.app(world.services, model));
    agent.jar.setCookie(user.cookie);
    return { ...user, agent };
  }
  const historyOf = async (user: User, id?: string) => {
    const res = await user.agent.get('/api/chat/history').query(id ? { conversationId: id } : {});
    expect(res.status).toBe(200);
    return res.body as ChatHistory;
  };

  it('survives a restart, including what a typed yes refers to', async () => {
    const first = scripted(
      { calls: [['add_to_cart', { dish_id: dish().id }]] },
      { calls: [['preview_order']] },
      { text: 'Here is your order.' },
    );
    const user = await newUser(first);
    await send(user, 'a snack for me');

    const later = scripted();
    const after = await afterRestart(user, later);
    const stored = await historyOf(after);
    expect(stored.conversationId).toBe('c1');
    expect(stored.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(stored.messages[0]!.parts).toEqual([{ type: 'text', text: 'a snack for me' }]);
    expect(stored.messages[1]!.parts.map((p) => p.type)).toEqual(
      expect.arrayContaining(['tool', 'preview', 'text']),
    );

    const parts = await send(after, 'yes');
    expect(dataOf(parts, 'order')).toHaveLength(1);
    expect((await historyOf(after, 'c1')).messages).toHaveLength(4);
  });

  it('is shown to the model again after a restart', async () => {
    const first = scripted({ text: 'Noted.' });
    const user = await newUser(first);
    await send(user, 'remember the word rhubarb');

    const later = scripted({ text: 'You said rhubarb.' });
    const parts = await send(await afterRestart(user, later), 'what did I say?');

    expect(textOf(parts)).toBe('You said rhubarb.');
    expect(later.saw()).toContain('remember the word rhubarb');
    expect(later.saw()).toContain('Noted.');
  });

  it("is never another user's, even by the same id", async () => {
    const first = scripted({ text: 'Hello.' });
    const owner = await newUser(first);
    await send(owner, 'my secret craving', 'shared-id');

    const theirs = scripted({ text: 'Hi.' });
    const other = await newUser(theirs);
    expect((await historyOf(other, 'shared-id')).messages).toEqual([]);
    expect((await historyOf(other)).messages).toEqual([]);
    await send(other, 'hello', 'shared-id');

    expect(theirs.saw()).not.toContain('secret craving');
    expect((await historyOf(owner, 'shared-id')).messages).toHaveLength(2);
  });
});
