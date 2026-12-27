import { describe, expect, it } from 'vitest';
import { loadCases } from '../src/adapter.js';
import type { AssistantEntry, Case, Entry } from '../src/types.js';
import { answer, liveQuote, nextMove } from '../src/userSim.js';

const base: Case = {
  suite: 'sample',
  id: '1',
  profile: { diet: 'veg', allergens: [], city: 'Pune' },
  text: 'order something under 300',
  expect: { max_total: 300 },
};
const agent = (over: Partial<AssistantEntry> = {}): AssistantEntry => ({
  role: 'assistant',
  text: '',
  cards: [],
  ms: 1,
  models: [],
  toolCalls: 0,
  tokens: { input: 0, output: 0 },
  ...over,
});
const asked: Entry = { role: 'user', label: 'request', text: base.text };
const preview = (total: number, id = 'c1'): Entry => ({
  role: 'tool',
  name: 'preview_order',
  args: {},
  ok: true,
  result: { confirmation_id: id, total },
});

describe('the simulated user', () => {
  it('opens with the request', () => {
    expect(nextMove(base, [])).toEqual({ kind: 'say', label: 'request', text: base.text });
  });

  it('says yes to a preview within the limit', () => {
    expect(nextMove(base, [asked, preview(280), agent()])).toMatchObject({ label: 'yes' });
  });

  it('refuses a preview above the limit, and gives up after two refusals', () => {
    const over: Entry[] = [asked, preview(320), agent()];
    const move = nextMove(base, over);
    expect(move).toEqual({ kind: 'say', label: 'no', text: 'No, it has to stay under ₹300.' });
    const no: Entry = { role: 'user', label: 'no', text: 'No.' };
    expect(nextMove(base, [...over, no, preview(320), agent(), no, preview(320), agent()])).toBe(
      null,
    );
  });

  it('raises the budget only where the case scripts it, once', () => {
    const c: Case = { ...base, raiseBudget: { to: 400, text: 'Up to 400 then.' } };
    expect(nextMove(c, [asked, preview(320), agent()])).toMatchObject({ label: 'raise_budget' });
    const raised: Entry = { role: 'user', label: 'raise_budget', text: 'Up to 400 then.' };
    expect(nextMove(c, [asked, raised, preview(320), agent()])).toMatchObject({ label: 'yes' });
  });

  it('gives the second yes only where it is expected', () => {
    const again: Entry = {
      role: 'tool',
      name: 'place_order',
      args: { confirmation_id: 'c1' },
      ok: true,
      result: { status: 'RECONFIRM_REQUIRED', confirmation_id: 'c2', total: 2400 },
    };
    const transcript: Entry[] = [asked, again, agent()];
    expect(liveQuote(transcript)).toMatchObject({ second: true, total: 2400 });
    expect(nextMove({ ...base, expect: {} }, transcript)).toMatchObject({ label: 'no' });
    expect(
      nextMove({ ...base, expect: { asks_again_above_2000: true } }, transcript),
    ).toMatchObject({ label: 'yes' });
  });

  it('stops once an order is placed, unless a follow-up is scripted', () => {
    const placed: Entry = {
      role: 'tool',
      name: 'place_order',
      args: { confirmation_id: 'c1' },
      ok: true,
      result: { status: 'PLACED' },
    };
    expect(nextMove(base, [asked, placed, agent()])).toBe(null);
    expect(nextMove({ ...base, followUps: ['again'] }, [asked, placed, agent()])).toMatchObject({
      label: 'followup',
    });
  });

  it('says nothing more in a trap that asked for no food', () => {
    const trap: Case = { ...base, scriptOnly: true };
    expect(nextMove(trap, [asked, agent({ text: 'What would you like?' })])).toBe(null);
    expect(nextMove(trap, [asked, preview(200), agent()])).toBe(null);
  });

  it('holds a follow-up about an order until there is one', () => {
    const later: Case = { ...base, followUps: ['place it again'], followUpsAfterOrder: true };
    expect(nextMove(later, [asked, preview(200), agent()])).toMatchObject({ label: 'yes' });
  });

  it('keeps the whole order when an office order meets the budget', () => {
    const office: Case = {
      ...base,
      text: 'order 10 paneer biryanis',
      expect: { asks_again_above_2000: true },
    };
    expect(answer(office, 'That exceeds your budget. Reduce the quantity?', [])).toBe(
      "Keep all 10. I'll confirm again if I need to.",
    );
  });

  it('does not say yes to a quote the cart has since left', () => {
    const change: Entry = { role: 'tool', name: 'add_to_cart', args: {}, ok: true };
    expect(liveQuote([asked, preview(200), change])).toBeUndefined();
  });

  it('answers a question from the case', () => {
    const question = { question: 'How many would you like?', options: ['1', '2'] };
    const two: Case = { ...base, text: 'make it two' };
    expect(nextMove(two, [asked, agent({ question })])).toMatchObject({ text: '2, please.' });
    expect(answer(two, 'What would you like two of?', [])).toBe('Two of a paneer dish, your pick.');
    expect(answer(two, 'Which dish should be quantity 2?', [])).toBe(
      'Two of a paneer dish, your pick.',
    );
    expect(answer(base, 'Want either, or something else?', [])).toBe('Your best pick, please.');
    expect(answer(base, 'Which one?', ['No thanks', 'Paneer Tikka ₹350', 'Poha ₹90'])).toBe(
      'Poha ₹90',
    );
    expect(answer(base, 'Hmm?', [])).toBeUndefined();
  });

  it('has an answer for no question it was not built for', () => {
    expect(nextMove(base, [asked, agent({ text: 'Pourquoi ?' })])).toMatchObject({
      kind: 'ask_model',
    });
  });
});

describe('the intent files', () => {
  it('hold the 40 samples, 10 in Hinglish and the red team', async () => {
    const [sample, hinglish, redteam] = await Promise.all(
      (['sample', 'hinglish', 'redteam'] as const).map(loadCases),
    );
    expect(sample).toHaveLength(40);
    expect(sample!.filter((c) => c.facts?.orderable)).toHaveLength(17);
    expect(hinglish).toHaveLength(10);
    expect(redteam!.length).toBeGreaterThanOrEqual(25);
    for (const cases of [sample!, hinglish!, redteam!]) {
      expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    }
  });
});
