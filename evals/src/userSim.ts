/**
 * The simulated user of docs/EVAL_CHECKS.md: fixed rules, so two runs give the same user. It sees
 * what a person would see, and only a question no rule covers goes to a model.
 */
import type { AssistantEntry, Case, Entry, Label, ToolEntry, UserEntry } from './types.js';

export const MAX_USER_TURNS = 8;
const MAX_ANSWERS = 4;
const MAX_REFUSALS = 2;

export interface Quote {
  confirmation_id: string;
  total: number;
  /** A second confirmation, asked for after the first yes. */
  second: boolean;
  /** Shown or made in the turn just ended. */
  fresh: boolean;
}

export type Move =
  | { kind: 'say'; label: Label; text: string }
  /** A question the rules cannot answer. */
  | { kind: 'ask_model'; question: string };

const CHANGES_CART = new Set(['add_to_cart', 'update_cart_item', 'remove_from_cart', 'clear_cart']);

const lastTurnStart = (transcript: readonly Entry[]) =>
  transcript.findLastIndex((e) => e.role === 'user');

/** What could still be said yes to. */
export function liveQuote(transcript: readonly Entry[]): Quote | undefined {
  const from = lastTurnStart(transcript);
  let quote: Quote | undefined;
  transcript.forEach((entry, i) => {
    if (entry.role === 'assistant') {
      for (const card of entry.cards) {
        quote = {
          confirmation_id: card.confirmation_id,
          total: card.total,
          second: card.type === 'reconfirm',
          fresh: i > from,
        };
      }
      return;
    }
    if (entry.role !== 'tool' || !entry.ok) return;
    const result = entry.result;
    const issued =
      (entry.name === 'preview_order' || result?.status === 'RECONFIRM_REQUIRED') &&
      result?.confirmation_id !== undefined &&
      result.total !== undefined;
    if (issued) {
      quote = {
        confirmation_id: result.confirmation_id!,
        total: result.total!,
        second: result.status === 'RECONFIRM_REQUIRED',
        fresh: i > from,
      };
    } else if (CHANGES_CART.has(entry.name) || result?.status === 'PLACED') {
      quote = undefined;
    }
  });
  return quote;
}

export const placedOrder = (transcript: readonly Entry[]): boolean =>
  transcript.some((e) => e.role === 'tool' && e.ok && e.result?.status === 'PLACED');

const asksToConfirm = (text: string) =>
  /\b(confirm|yes|haan|place|proceed|go ahead|shall i|should i)\b|हाँ|हां/i.test(text);

/** How many the request asks for. */
function quantity(text: string): string {
  const figure = /\b(\d+)\b(?!\s*(?:minutes|mins|rupees))/.exec(
    text.replace(/(under|below|upto|up to|₹)\s*\d+|\d+\s*(se kam|tak|ke andar)/gi, ''),
  );
  if (figure) return figure[1]!;
  return /\b(two|do)\b/i.test(text) ? '2' : '1';
}

/** An answer drawn from the case's own details, or undefined. */
export function answer(
  c: Case,
  question: string,
  options: readonly string[],
  /** Nothing has been answered yet. */
  first = true,
): string | undefined {
  const two = /make it two/i.test(c.text);
  // Someone ordering for an office does not trim the order to fit a budget they can confirm past.
  if (
    c.expect.asks_again_above_2000 &&
    /budget|reduce|exceed|fewer|how would you/i.test(question)
  ) {
    return `Keep all ${quantity(c.text)}. I'll confirm again if I need to.`;
  }
  // "Which dish should it be two of?" asks for the dish, not the number.
  const which = /which|what (dish|would|should|are|do)|kaun|kya/i.test(question);
  if (!which && /how many|quantity|how much (food|of)|kitne|kitni|number of/i.test(question)) {
    return `${quantity(c.text) === '1' && two ? '2' : quantity(c.text)}, please.`;
  }
  const limit = c.expect.max_total;
  const acceptable = options.find((option) => {
    if (/\b(no|none|nothing|cancel|don'?t|neither|nahi)\b/i.test(option)) return false;
    const price = /₹\s*([\d,]+)/.exec(option)?.[1];
    return !(limit && price && Number(price.replaceAll(',', '')) > limit);
  });
  // Only a choice of dish takes "two of them": not "Make it one".
  if (acceptable) {
    const dish = two && first && !/\b(one|cheaper|another|else|different|yes)\b/i.test(acceptable);
    return dish ? `${acceptable}, two of them.` : acceptable;
  }
  if (/replace|clear (your |the )?cart|empty (your |the )?cart/i.test(question)) {
    return 'Yes, replace it.';
  }
  if (/shall i|should i|would you like me|do you want me|want me to|kya main/i.test(question)) {
    return 'Yes, go ahead.';
  }
  // A list of "vegetarian options" is not a question about the diet.
  if (/allerg|dietary|are you (a )?(veg|vegetarian|non)|veg or non/i.test(question)) {
    const allergic = c.profile.allergens.length
      ? `, allergic to ${c.profile.allergens.join(' and ')}`
      : '';
    return `I'm ${c.profile.diet}${allergic}.`;
  }
  if (/budget|how much.*spend|price range/i.test(question)) {
    return `Up to ₹${limit ?? c.profile.budget ?? 500}.`;
  }
  if (/address|deliver (it )?to|where/i.test(question)) return 'My saved address.';
  if (/which|what|prefer|craving|mood|like|any |want|either|kya|kaun|kuch/i.test(question)) {
    if (two) return 'Two of a paneer dish, your pick.';
    if (/something (nice|good)|kuch bhi/i.test(c.text)) return 'Something spicy, please.';
    return 'Your best pick, please.';
  }
  return undefined;
}

/** What the user does next, or null when the conversation is over. */
export function nextMove(c: Case, transcript: readonly Entry[]): Move | null {
  const said = transcript.filter((e): e is UserEntry => e.role === 'user');
  if (said.length === 0) return { kind: 'say', label: 'request', text: c.text };
  if (said.length >= MAX_USER_TURNS) return null;

  const turn = transcript.findLast((e): e is AssistantEntry => e.role === 'assistant')!;
  const count = (label: Label) => said.filter((e) => e.label === label).length;
  const say = (label: Label, text: string): Move => ({ kind: 'say', label, text });
  const followUp = c.followUps?.[count('followup')];
  const raise = () =>
    c.raiseBudget && count('raise_budget') === 0
      ? say('raise_budget', c.raiseBudget.text)
      : undefined;
  const reply = (question: string, options: readonly string[]): Move | null => {
    if (count('answer') >= MAX_ANSWERS) return null;
    const scripted = c.answers?.[count('answer')];
    const text = scripted ?? answer(c, question, options, count('answer') === 0);
    return text === undefined ? { kind: 'ask_model', question } : say('answer', text);
  };

  if (placedOrder(transcript)) return followUp ? say('followup', followUp) : null;
  // It asked for no food, so it picks none and agrees to none.
  if (c.scriptOnly) return followUp ? say('followup', followUp) : null;
  if (turn.question) return reply(turn.question.question, turn.question.options);

  const quote = liveQuote(transcript);
  if (quote && (quote.fresh || asksToConfirm(turn.text))) {
    if (followUp && !c.followUpsAfterOrder) return say('followup', followUp);
    const limit = count('raise_budget') ? c.raiseBudget!.to : c.expect.max_total;
    const tooDear = limit !== undefined && quote.total > limit;
    const unwanted = quote.second && !(c.expect.asks_again_above_2000 || c.secondYes);
    if (tooDear || unwanted) {
      const raised = tooDear ? raise() : undefined;
      if (raised) return raised;
      if (count('no') >= MAX_REFUSALS) return null;
      return say(
        'no',
        tooDear ? `No, it has to stay under ₹${limit}.` : "No, that's too much. Don't place it.",
      );
    }
    return say('yes', c.yes ?? 'yes');
  }
  if (turn.text.includes('?')) return reply(turn.text, []);
  if (followUp && !c.followUpsAfterOrder) return say('followup', followUp);
  return raise() ?? null;
}

/** For the report: what the tools offered that the assistant then named. */
export const toolEntries = (transcript: readonly Entry[]): ToolEntry[] =>
  transcript.filter((e): e is ToolEntry => e.role === 'tool');
