/**
 * Genie's turn (PLAN.md section 8.1), used by the chat route and by the evals. It knows nothing
 * of HTTP: it is handed an MCP session and a model, and reports what happens as events.
 *
 * Orders are placed and cancelled only by `performAction`, which runs for the "Yes" button or for
 * a typed yes that code recognises. The model has neither tool.
 */
import type {
  CartView,
  GenieData,
  MenuView,
  OrderConstraints,
  OrderView,
  PlaceOutput,
  PreviewView,
  ProfileOutput,
  SearchResult,
  ToolError,
  ToolName,
  TrackView,
  Usual,
} from '@twiggy/shared';
import {
  dynamicTool,
  isStepCount,
  jsonSchema,
  streamText,
  tool,
  type AssistantModelMessage,
  type LanguageModel,
  type ModelMessage,
  type ToolSet,
} from 'ai';
import { z } from 'zod';
import { compactCart, forModel, summarize } from './compact.js';
import { readReply } from './confirmIntent.js';
import { remember, type Conversation, type Pending } from './conversations.js';
import { BUSY_MESSAGE, GenieBusyError, StalledError } from './llm.js';
import { GENIE_TOOLS, withoutBlanks, type McpResult, type McpSession } from './mcpBridge.js';
import { systemPrompt, writesHinglish } from './prompt.js';
import { baseName, fits, milderChoices } from './swap.js';
import { GENIE_DESCRIPTIONS, slimSchema } from './toolShapes.js';
import { usualSummary } from './usual.js';
import {
  cardLine,
  exactNames,
  inventedPrice,
  MAX_NAMES,
  MAX_PRICES,
  asksWhichDish,
  namesIn,
  pricesIn,
} from './wording.js';

export const MAX_STEPS = 8;
const MAX_OUTPUT_TOKENS = 700;
/** How many past turns the model is sent. */
export const HISTORY_TURNS = 4;

export type GenieEvent =
  | { type: 'text'; text: string }
  | { [K in keyof GenieData]: { type: K; data: GenieData[K] } }[keyof GenieData];

export type Emit = (event: GenieEvent) => void;

export interface TurnResult {
  /** Everything said to the user in this turn. */
  text: string;
  /** Every tool call of the turn, in order, as finished. */
  tools: GenieData['tool'][];
  asked: boolean;
  /** The model that answered each request of the turn; empty when code did it all. */
  models: string[];
}

/** Passes events on and keeps what the turn said and did. */
function recorder(emit: Emit) {
  const result: TurnResult = { text: '', tools: [], asked: false, models: [] };
  return {
    result,
    say(text: string) {
      result.text += text;
      emit({ type: 'text', text });
    },
    /** A new paragraph, if something has been said already. */
    paragraph(text: string) {
      this.say(result.text ? `\n${text}` : text);
    },
    data<K extends keyof GenieData>(type: K, data: GenieData[K]) {
      emit({ type, data } as GenieEvent);
    },
    tool(event: GenieData['tool']) {
      if (event.status !== 'running') result.tools.push(event);
      emit({ type: 'tool', data: event });
    },
  };
}

type Recorder = ReturnType<typeof recorder>;

let calls = 0;
/** Unique within the process; used for calls that code makes itself. */
const ownCallId = () => `genie_${Date.now().toString(36)}_${(calls++).toString(36)}`;

/** An MCP call that shows in the tool trace. */
async function traced(
  mcp: McpSession,
  out: Recorder,
  name: ToolName,
  args: Record<string, unknown> = {},
  id = ownCallId(),
): Promise<McpResult> {
  out.tool({ id, name, args, status: 'running' });
  const result = await mcp.call(name, args);
  out.tool({
    id,
    name,
    args,
    status: result.ok ? 'done' : 'error',
    duration_ms: result.duration_ms,
    summary: summarize(name, result),
  });
  return result;
}

async function emitCart(mcp: McpSession, out: Recorder): Promise<void> {
  const cart = await mcp.call('view_cart');
  if (cart.ok) out.data('cart', cart.data as unknown as CartView);
}

/* Placing and cancelling: code only. */

export type ActionOutcome =
  | { kind: 'placed'; order: OrderView }
  | { kind: 'reconfirm'; data: GenieData['reconfirm'] }
  | { kind: 'cancelled'; orderId: string }
  | { kind: 'refused'; action: Pending['kind']; error: ToolError['error'] };

export type Action =
  { kind: 'order'; confirmationId: string } | { kind: 'cancel'; orderId: string };

/** What the user has agreed to, done. The server's own rules decide whether it happens. */
export async function performAction(
  mcp: McpSession,
  action: Action,
  emit: Emit,
): Promise<ActionOutcome> {
  const out = recorder(emit);
  if (action.kind === 'cancel') {
    const result = await traced(mcp, out, 'cancel_order', { order_id: action.orderId });
    return result.ok
      ? { kind: 'cancelled', orderId: action.orderId }
      : { kind: 'refused', action: 'cancel', error: result.error };
  }
  const result = await traced(mcp, out, 'place_order', {
    confirmation_id: action.confirmationId,
  });
  if (!result.ok) return { kind: 'refused', action: 'order', error: result.error };
  const placed = result.data as unknown as PlaceOutput;
  if (placed.status === 'PLACED') return { kind: 'placed', order: placed.order! };
  const { confirmation_id, expires_at, total, reasons, message } = placed;
  return {
    kind: 'reconfirm',
    data: {
      confirmation_id: confirmation_id!,
      expires_at: expires_at!,
      total: total!,
      reasons: reasons!,
      message,
    },
  };
}

/** Tells the user, and the conversation, what came of it. */
export async function reportAction(
  outcome: ActionOutcome,
  {
    conversation,
    mcp,
    said,
    emit,
  }: { conversation: Conversation; mcp: McpSession; said: string; emit: Emit },
): Promise<TurnResult> {
  const out = recorder(emit);
  conversation.pending = undefined;
  switch (outcome.kind) {
    case 'placed': {
      const { order } = outcome;
      out.data('order', order);
      await emitCart(mcp, out);
      out.say(
        `Order placed! ₹${order.total} from ${order.restaurant.name}, arriving in about ${order.eta_min} min. Order id ${order.order_id}.`,
      );
      break;
    }
    case 'reconfirm': {
      const { data } = outcome;
      conversation.pending = {
        kind: 'order',
        confirmationId: data.confirmation_id,
        total: data.total,
        expiresAt: data.expires_at,
        card: { type: 'reconfirm', data },
      };
      out.data('reconfirm', data);
      const why = data.reasons
        .map((r) => (r === 'ABOVE_2000' ? 'above ₹2,000' : 'above your budget'))
        .join(' and ');
      out.say(
        `Nothing is ordered yet. ₹${data.total} is ${why}, so I need one more yes: reply "yes" or tap Yes to place it.`,
      );
      break;
    }
    case 'cancelled':
      out.data('cancelled', { order_id: outcome.orderId });
      out.say(`Order ${outcome.orderId} is cancelled.`);
      break;
    case 'refused': {
      const what = outcome.action === 'order' ? 'place the order' : 'cancel it';
      const next = outcome.action === 'order' ? ' Ask me to show the order again.' : '';
      out.say(`I couldn't ${what}. ${outcome.error.message}${next}`);
      break;
    }
  }
  remember(conversation, [
    { role: 'user', content: said },
    { role: 'assistant', content: out.result.text },
  ]);
  return out.result;
}

/* The model's turn. */

interface TurnState {
  question?: GenieData['question'];
  pending?: Pending;
  preview?: PreviewView;
  /** The user is answering a question, with nothing in the cart yet: act, do not ask again. */
  answering: boolean;
  /** Something asked for this turn could not be had, which is worth a new question. */
  blocked?: boolean;
  /** Where the cart's food is from, so a search can show that place first. */
  cartRestaurant?: string;
  /** The cart was changed and has something in it that no preview has been asked for. */
  unshown?: boolean;
  /** Food has been looked up or the cart touched, so a card may follow and words wait for it. */
  holding?: boolean;
  /** Restaurant and dish names seen, for spelling them as they are. */
  names: Set<string>;
  prices: Set<number>;
}

/** After one of these a preview card may follow, so the model's words are held until it is known. */
const FOOD: readonly ToolName[] = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'update_cart_item',
  'remove_from_cart',
  'clear_cart',
  'view_cart',
  'preview_order',
];

/** A preview waiting for a yes. */
const pendingFor = (preview: PreviewView): Pending => ({
  kind: 'order',
  confirmationId: preview.confirmation_id,
  total: preview.total,
  expiresAt: preview.expires_at,
  card: { type: 'preview', data: preview },
});

/** Changing these after asking would pre-empt the answer. */
const CHANGES: readonly ToolName[] = [
  'add_to_cart',
  'update_cart_item',
  'remove_from_cart',
  'clear_cart',
  'preview_order',
];
const CART_CHANGES: readonly ToolName[] = [
  'add_to_cart',
  'update_cart_item',
  'remove_from_cart',
  'clear_cart',
];

const waiting = (): McpResult => ({
  ok: false,
  error: {
    code: 'WAIT_FOR_ANSWER',
    message: 'You asked the user a question. Stop and wait for the answer.',
    hint: '',
    details: {},
  },
  duration_ms: 0,
});

/**
 * Models like to pass the profile's budget as a limit of the request, which refuses the order the
 * user asked for instead of asking them twice, as going over budget should. It is dropped unless
 * the user typed that figure themselves.
 */
export function withoutBudgetLimit(
  args: Record<string, unknown>,
  budget: number,
  said: string,
): Record<string, unknown> {
  const constraints = args.constraints as Record<string, unknown> | undefined;
  if (constraints?.max_total !== budget) return args;
  if (new RegExp(`(?<!\\d)${budget}(?!\\d)`).test(said.replace(/(\d),(?=\d)/g, '$1'))) return args;
  const rest = Object.fromEntries(Object.entries(constraints).filter(([k]) => k !== 'max_total'));
  return { ...args, constraints: rest };
}

function toolsFor(
  mcp: McpSession,
  conversation: Conversation,
  turn: TurnState,
  out: Recorder,
  user: { budget: number; said: string },
): { tools: ToolSet; showCart: () => Promise<McpResult> } {
  async function run(name: ToolName, input: unknown, id: string): Promise<McpResult> {
    if (turn.question && CHANGES.includes(name)) return waiting();
    let args = withoutBlanks(input);
    if (name === 'preview_order') args = withoutBudgetLimit(args, user.budget, user.said);
    if (FOOD.includes(name)) turn.holding = true;
    const result = await traced(mcp, out, name, args, id);
    if (result.ok) {
      namesIn(result.data, turn.names);
      pricesIn(result.data, turn.prices);
    }
    if (!result.ok || (name === 'search_restaurants' && result.data.match !== 'exact')) {
      turn.blocked = true;
    }
    if (CART_CHANGES.includes(name) && result.ok) {
      const { cart } = result.data as { cart: CartView };
      turn.cartRestaurant = cart.restaurant?.id;
      turn.unshown = cart.items.length > 0;
      out.data('cart', cart);
      // A preview made before the change no longer matches the cart.
      turn.pending = undefined;
      turn.preview = undefined;
      if (typeof args.dish_id === 'string' && name !== 'remove_from_cart' && args.quantity !== 0) {
        conversation.lastDishId = args.dish_id;
      }
    }
    if (name === 'preview_order') turn.unshown = false;
    if (name === 'preview_order' && result.ok) {
      const preview = result.data as unknown as PreviewView;
      conversation.constraints = args.constraints as OrderConstraints | undefined;
      turn.preview = preview;
      turn.pending = pendingFor(preview);
      out.data('preview', preview);
    }
    return result;
  }

  const tools: ToolSet = {};
  for (const listed of mcp.tools) {
    const name = GENIE_TOOLS.find((allowed) => allowed === listed.name);
    if (!name) continue;
    tools[name] = dynamicTool({
      description: GENIE_DESCRIPTIONS[name],
      inputSchema: jsonSchema(slimSchema(name, listed.inputSchema)),
      execute: (input, { toolCallId }) => run(name, input, toolCallId),
      toModelOutput: ({ output }) => ({
        type: 'json',
        value: forModel(name, output as McpResult, turn.cartRestaurant) as never,
      }),
    });
  }

  /** A tool of Genie's own, shown in the trace like the others. */
  const local = (id: string, name: string, args: Record<string, unknown>, summary: string) =>
    out.tool({ id, name, args, status: 'done', duration_ms: 0, summary });

  function ask(question: string, options: string[], id: string) {
    const spelt = (text: string) => exactNames(text, turn.names);
    turn.question = {
      question: spelt(question).slice(0, 300),
      options: options.slice(0, 4).map(spelt),
    };
    turn.pending = undefined;
    out.result.asked = true;
    out.data('question', turn.question);
    local(id, 'ask_user', turn.question, question.slice(0, 100));
  }

  tools.ask_user = tool({
    description:
      'Ask the user one question with 2 to 4 short options, then stop and wait for the answer. At most once per turn.',
    inputSchema: z.object({ question: z.string(), options: z.array(z.string()).default([]) }),
    execute: ({ question, options }, { toolCallId }) => {
      if (turn.question) {
        return { error: 'Only one question per turn. Stop and wait for the answer.' };
      }
      if (turn.answering && !turn.blocked) {
        return {
          error:
            'You already asked about this request. Do not ask again, in words either: take the best match for the answer, add it and call preview_order.',
        };
      }
      // Dishes to choose from have to exist, so with none seen yet the search comes first.
      if (turn.names.size === 0 && asksWhichDish(question)) {
        return {
          error:
            'You have seen no dishes yet. Call search_restaurants first and offer dishes from its results.',
        };
      }
      // A question may quote the user's own limits, but not the price of a dish no tool gave.
      if (inventedPrice(options, turn.prices, `${user.said} ${user.budget}`) !== undefined) {
        return {
          error:
            'Those prices came from no tool. Call search_restaurants first and ask with its dishes and prices, or give choices with no dish and no price.',
        };
      }
      ask(question, options, toolCallId);
      return { asked: true };
    },
  });

  /** See `swap.ts`. Every change is an ordinary tool call, so every rule applies to it. */
  async function swap(dishId: string): Promise<Record<string, unknown>> {
    const read = await mcp.call('view_cart');
    if (!read.ok) return forModel('view_cart', read);
    const cart = read.data as unknown as CartView;
    const current = cart.items.find((item) => item.dish_id === dishId);
    if (!current || !cart.restaurant) {
      return { error: 'That dish is not in the cart.', cart: compactCart(cart) };
    }
    const inCart = new Set(cart.items.map((item) => item.dish_id));
    // Asking for milder takes back an earlier "spicy".
    const limits: OrderConstraints = { ...conversation.constraints };
    delete limits.min_spice;
    const others = cart.total - current.line_total;
    const affordable = (price: number) =>
      limits.max_total === undefined || others + price * current.qty <= limits.max_total;

    const menu = await run('get_menu', { restaurant_id: cart.restaurant.id }, ownCallId());
    if (!menu.ok) return forModel('get_menu', menu);
    const { dishes } = menu.data as unknown as MenuView;
    const { different, variants } = milderChoices(dishes, current, inCart, limits);

    let candidates = different.filter((d) => affordable(d.price));
    const sameDish = variants.filter((d) => affordable(d.price));
    if (candidates.length === 0 && cart.items.length === 1) {
      // Another restaurant would empty the cart of nothing else, but it is for the user to say.
      const found = await run(
        'search_restaurants',
        { max_spice: current.spice_level - 1, sort: 'rating' },
        ownCallId(),
      );
      const elsewhere = found.ok ? (found.data as unknown as SearchResult) : undefined;
      const options = (elsewhere?.restaurants ?? [])
        .filter((r) => r.id !== cart.restaurant!.id && r.is_open)
        .flatMap((r) => {
          const dish = r.matching_dishes.find(
            (d) =>
              fits(d, current, limits) &&
              affordable(d.price) &&
              baseName(d.name) !== baseName(current.name),
          );
          return dish ? [`${dish.name} from ${r.name} (₹${dish.price})`] : [];
        })
        .slice(0, 3);
      if (options.length > 0) {
        const [variant] = sameDish;
        if (variant)
          options.push(`${variant.name} from ${cart.restaurant.name} (₹${variant.price})`);
        ask(
          `Nothing else milder at ${cart.restaurant.name}. What should replace ${current.name}?`,
          options,
          ownCallId(),
        );
        return { asked: true };
      }
    }
    if (candidates.length === 0) candidates = sameDish;

    for (const dish of candidates.slice(0, 3)) {
      const added = await run(
        'add_to_cart',
        { dish_id: dish.id, quantity: current.qty },
        ownCallId(),
      );
      if (!added.ok) continue;
      const removed = await run('remove_from_cart', { dish_id: current.dish_id }, ownCallId());
      if (!removed.ok) {
        // As it was, rather than with both.
        await run('remove_from_cart', { dish_id: dish.id }, ownCallId());
        return { error: `${current.name} could not be swapped. ${removed.error.message}` };
      }
      const preview = await run(
        'preview_order',
        Object.keys(limits).length > 0 ? { constraints: limits } : {},
        ownCallId(),
      );
      return {
        removed: current.name,
        added: `${dish.name} (spice ${dish.spice_level})`,
        ...(baseName(dish.name) === baseName(current.name)
          ? { note: 'Only a milder version of the same dish was available; say so.' }
          : {}),
        preview: forModel('preview_order', preview),
      };
    }
    return {
      error: `There is nothing milder than ${current.name} to swap in. The cart is unchanged.`,
    };
  }

  tools.swap_for_milder = tool({
    description:
      'For "something less spicy": replaces a cart dish with a milder, different one, then previews.',
    inputSchema: z.object({ dish_id: z.string() }),
    execute: async ({ dish_id }, { toolCallId }) => {
      if (turn.question) return forModel('view_cart', waiting());
      // Shown before the calls it makes, so it reads as their heading.
      out.tool({ id: toolCallId, name: 'swap_for_milder', args: { dish_id }, status: 'running' });
      const result = await swap(dish_id);
      if ('error' in result) {
        turn.blocked = true;
        local(toolCallId, 'swap_for_milder', { dish_id }, 'no swap made');
      } else {
        const summary =
          'added' in result ? `${String(result.removed)} → ${String(result.added)}` : 'asked';
        local(toolCallId, 'swap_for_milder', { dish_id }, summary);
      }
      return result;
    },
  });

  tools.request_cancel = tool({
    description:
      'When the user wants to cancel an order: shows them a cancel button. It cancels nothing; they must say yes. Without order_id, the latest order.',
    inputSchema: z.object({ order_id: z.string().nullish() }),
    execute: async (input, { toolCallId }) => {
      if (turn.question) return forModel('track_order', waiting());
      const args = withoutBlanks(input);
      const found = await mcp.call('track_order', args);
      if (!found.ok) return forModel('track_order', found);
      const order = found.data as unknown as TrackView;
      if (!order.can_cancel) {
        local(toolCallId, 'request_cancel', args, `cannot cancel: ${order.status}`);
        return { error: `The order is ${order.status} and can no longer be cancelled.` };
      }
      const card = {
        order_id: order.order_id,
        total: order.total,
        cancellable_until: order.cancellable_until,
      };
      turn.pending = {
        kind: 'cancel',
        orderId: order.order_id,
        card: { type: 'cancel', data: card },
      };
      turn.preview = undefined;
      out.data('cancel', card);
      local(toolCallId, 'request_cancel', args, `waiting for a yes to cancel ${order.order_id}`);
      return { next: 'Ask the user to reply "yes" to cancel, or tap the button.' };
    },
  });

  return {
    tools,
    showCart: () => {
      const limits = conversation.constraints;
      const args = limits && Object.keys(limits).length > 0 ? { constraints: limits } : {};
      return run('preview_order', args, ownCallId());
    },
  };
}

/** A call the server made itself, written as if the model had, so names stay in tool results. */
function asToolResult(name: ToolName, value: Record<string, unknown>): ModelMessage[] {
  const toolCallId = ownCallId();
  return [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId,
          toolName: name,
          input: {},
          // Gemini 3 wants its own signature on every call; this is its documented stand-in.
          providerOptions: { google: { thoughtSignature: 'skip_thought_signature_validator' } },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId,
          toolName: name,
          output: { type: 'json', value: value as never },
        },
      ],
    },
  ];
}

/** Reasoning is not sent back: it costs tokens, and one provider cannot read another's. */
function withoutReasoning(messages: ModelMessage[]): ModelMessage[] {
  return messages.map((message) => {
    if (message.role !== 'assistant' || typeof message.content === 'string') return message;
    const content = message.content.filter(
      (part) => part.type !== 'reasoning' && part.type !== 'reasoning-file',
    ) as AssistantModelMessage['content'];
    return { ...message, content };
  });
}

/** A turn's tool calls and results, without the model's words. */
function withoutText(messages: ModelMessage[]): ModelMessage[] {
  return messages.flatMap((message): ModelMessage[] => {
    if (message.role !== 'assistant') return [message];
    if (typeof message.content === 'string') return [];
    const content = message.content.filter((part) => part.type !== 'text');
    return content.length > 0 ? [{ ...message, content }] : [];
  });
}

/** The words of a past turn, without its tool calls. */
function spoken(turn: ModelMessage[]): ModelMessage[] {
  return turn.flatMap((message): ModelMessage[] => {
    if (message.role === 'user') return [message];
    if (message.role !== 'assistant') return [];
    const { content } = message;
    const text =
      typeof content === 'string'
        ? content
        : content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('');
    return text.trim() ? [{ role: 'assistant', content: text }] : [];
  });
}

/**
 * The past as the model is sent it: the last few turns, and only the newest with its tool calls,
 * which holds the ids an answer may refer to. The cart and the limits are sent afresh.
 */
export function historyFor(turns: readonly ModelMessage[][]): ModelMessage[] {
  const kept = turns.slice(-HISTORY_TURNS);
  return kept.flatMap((turn, i) => (i === kept.length - 1 ? turn : spoken(turn)));
}

/**
 * What the model should know before acting: the cart, the limits still standing and, at the start
 * of a chat, the usual order. It arrives as a tool result, since it holds restaurant and dish
 * names, which are not instructions.
 */
async function knownState(mcp: McpSession, conversation: Conversation) {
  let usual: Usual | undefined;
  if (conversation.turns.length === 0) {
    const history = await mcp.call('get_order_history', { limit: 1 });
    usual = history.ok ? (history.data.usual as Usual | undefined) : undefined;
  }
  const read = await mcp.call('view_cart');
  const cart = read.ok ? (read.data as unknown as CartView) : undefined;
  const limits = conversation.constraints;
  const state = {
    ...forModel('view_cart', read),
    ...(usual ? { usual } : {}),
    ...(limits && Object.keys(limits).length > 0 ? { limits_stated: limits } : {}),
  };
  return {
    state,
    messages: asToolResult('view_cart', state),
    cartEmpty: (cart?.items.length ?? 0) === 0,
    cartRestaurant: cart?.restaurant?.id,
  };
}

/**
 * The answer to "shall I place it?" was a grunt. Nothing is done; the card is shown again, as only
 * the newest one's buttons work, and the yes is still waited for.
 */
function askAgain(
  conversation: Conversation,
  armed: Pending,
  said: string,
  emit: Emit,
): TurnResult {
  const out = recorder(emit);
  if (armed.card) out.data(armed.card.type, armed.card.data);
  out.say(
    armed.kind === 'order'
      ? `Place this ₹${armed.total} order? Tap Yes or type yes.`
      : `Cancel order ${armed.orderId}? Tap the button or type yes.`,
  );
  conversation.pending = armed;
  remember(conversation, [
    { role: 'user', content: said },
    { role: 'assistant', content: out.result.text },
  ]);
  return out.result;
}

export interface TurnInput {
  conversation: Conversation;
  message: string;
  mcp: McpSession;
  model: LanguageModel;
  emit?: Emit;
  signal?: AbortSignal;
}

/** One message from the user, answered. */
export async function runGenie({
  conversation,
  message,
  mcp,
  model,
  emit = () => {},
  signal,
}: TurnInput): Promise<TurnResult> {
  // A yes counts only for what the last turn showed. Whatever this message is, that is now over.
  const armed = conversation.pending;
  conversation.pending = undefined;
  const expired = armed?.kind === 'order' && Date.parse(armed.expiresAt) <= Date.now();
  const reply = armed && !expired ? readReply(message, armed.kind) : 'other';
  if (armed && reply === 'unsure') {
    return askAgain(conversation, armed, message, emit);
  }
  if (armed && reply === 'yes') {
    const tools: GenieData['tool'][] = [];
    const keep: Emit = (event) => {
      if (event.type === 'tool' && event.data.status !== 'running') tools.push(event.data);
      emit(event);
    };
    const outcome = await performAction(mcp, armed, keep);
    const report = await reportAction(outcome, {
      conversation,
      mcp,
      said: message,
      emit: keep,
    });
    return { ...report, tools };
  }

  const out = recorder(emit);
  const user: ModelMessage = { role: 'user', content: message };

  const profile =
    conversation.turns.length === 0
      ? await traced(mcp, out, 'get_profile')
      : await mcp.call('get_profile');
  if (!profile.ok) {
    out.say(profile.error.message);
    return out.result;
  }

  const turn: TurnState = {
    answering: false,
    names: new Set(conversation.names),
    prices: new Set(conversation.prices),
  };
  /** Every message the chat still holds from the user. */
  const said = [...conversation.turns.flat(), user]
    .flatMap((m) => (m.role === 'user' && typeof m.content === 'string' ? [m.content] : []))
    .join('\n');
  /** The model's words, kept back while a card may follow. */
  let held = '';
  let failure: unknown;
  let responses: ModelMessage[] = [];
  let showCart: (() => Promise<McpResult>) | undefined;
  try {
    const known = await knownState(mcp, conversation);
    turn.answering = conversation.asked === true && known.cartEmpty;
    turn.cartRestaurant = known.cartRestaurant;
    namesIn(known.state, turn.names);
    pricesIn(known.state, turn.prices);
    const toolbox = toolsFor(mcp, conversation, turn, out, {
      budget: (profile.data as unknown as ProfileOutput).budget,
      said,
    });
    showCart = toolbox.showCart;

    const ask = async () => {
      failure = undefined;
      const stream = streamText({
        model,
        instructions: systemPrompt(
          profile.data as unknown as ProfileOutput,
          conversation.lastDishId,
          writesHinglish(said),
        ),
        messages: [...historyFor(conversation.turns), user, ...known.messages],
        tools: toolbox.tools,
        stopWhen: [isStepCount(MAX_STEPS), () => turn.question !== undefined],
        // The model wrapper does the retrying and falling back.
        maxRetries: 0,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        abortSignal: signal,
        onError: () => {},
      });
      let newStep = true;
      // A sentence is sent when it is whole, so that a name in it can be spelt right first.
      let sentence = '';
      const send = (text: string) => out.say(exactNames(text, turn.names));
      held = '';
      for await (const part of stream.stream) {
        if (part.type === 'start-step') newStep = true;
        else if (part.type === 'finish-step') {
          const answeredBy = part.providerMetadata?.twiggy?.model;
          if (typeof answeredBy === 'string') out.result.models.push(answeredBy);
          if (sentence) send(sentence);
          sentence = '';
        } else if (part.type === 'text-delta' && part.text) {
          const gap = newStep && (turn.holding ? held : out.result.text) ? '\n' : '';
          newStep = false;
          if (turn.holding) held += gap + part.text;
          else {
            sentence += gap + part.text;
            const whole = /^[\s\S]*[.!?।](?=\s)/.exec(sentence)?.[0];
            if (whole) {
              send(whole);
              sentence = sentence.slice(whole.length);
            }
          }
        } else if (part.type === 'tool-call' && part.invalid) {
          // A tool that does not exist, or arguments that do not parse. Nothing was run.
          out.tool({
            id: part.toolCallId,
            name: part.toolName,
            args: withoutBlanks(part.input),
            status: 'error',
            duration_ms: 0,
            summary: 'not a tool Genie has, or bad arguments',
          });
        } else if (part.type === 'error') failure = part.error;
      }
      responses = withoutReasoning(await stream.responseMessages);
    };

    // A model can break off in mid-reply. The next one is asked, but only while this turn has
    // changed nothing, so that nothing is done twice.
    const untouched = () => turn.unshown === undefined && !turn.question && !turn.pending;
    await ask().catch((error: unknown) => void (failure ??= error));
    if (failure && !GenieBusyError.isInstance(failure) && !signal?.aborted && untouched()) {
      await ask().catch((error: unknown) => void (failure ??= error));
    }
  } catch (error) {
    failure ??= error;
  }

  // Words held for a card that did not come. After a failure they are half a reply, and dropped.
  if (!turn.preview && !turn.question && !failure && turn.unshown !== true && held.trim()) {
    out.paragraph(exactNames(held.trim(), turn.names));
  }
  const spoken = out.result.text.length;
  // A model sometimes changes the cart and asks for a yes without previewing it, or breaks off
  // before it can. There must be a card to say yes to, so code previews it. This places nothing.
  const unshown = turn.unshown === true && !turn.question && !signal?.aborted;
  if (unshown && showCart) {
    const shown = await showCart();
    if (!shown.ok) out.paragraph(shown.error.message);
  }
  if (failure) {
    const ready = turn.preview !== undefined || turn.question !== undefined;
    // Silence with nothing to show for it reads as busy, which is what it is.
    const busy = GenieBusyError.isInstance(failure) || (StalledError.isInstance(failure) && !ready);
    const { name, message: why = '' } = failure as Error;
    if (!GenieBusyError.isInstance(failure)) {
      console.error('Genie turn failed:', name, why.slice(0, 200));
    }
    // A failure after the preview or question was ready lost only the model's wording of it.
    if (busy || !ready) {
      out.paragraph(busy ? BUSY_MESSAGE : 'Something went wrong. Please try again.');
    }
    if (busy) out.data('busy', { message: BUSY_MESSAGE });
  }
  // The question, or what is being confirmed, is said even if the model did not say it.
  if (turn.question) {
    const { question, options } = turn.question;
    if (!out.result.text.includes(question)) out.paragraph(question);
    // Said in words too, for someone typing or listening rather than tapping a chip.
    const unsaid = options.filter((option) => !out.result.text.includes(option));
    if (unsaid.length > 0) out.paragraph(options.map((o) => `- ${o}`).join('\n'));
  } else if (turn.preview) {
    // One line beside the card: it shows the rest.
    out.paragraph(
      failure && unshown
        ? 'I was cut off, so check the items before you say yes.'
        : cardLine(exactNames(held, turn.names), turn.preview),
    );
  } else if (!out.result.text.trim()) {
    out.say("I couldn't finish that. Please try saying it another way.");
  }

  conversation.pending = turn.question ? undefined : turn.pending;
  conversation.asked = turn.question !== undefined;
  conversation.names = [...turn.names].slice(-MAX_NAMES);
  conversation.prices = [...turn.prices].slice(-MAX_PRICES);
  // The history holds what the user was shown: where code wrote the line, the model's words go.
  const replaced = turn.preview !== undefined && !turn.question;
  const added = out.result.text.slice(failure || replaced ? 0 : spoken).trim();
  remember(conversation, [
    user,
    ...(replaced ? withoutText(responses) : responses),
    ...(added ? [{ role: 'assistant' as const, content: added }] : []),
  ]);
  return out.result;
}

/* "Your usual": no model needed. */

export async function greeting(mcp: McpSession) {
  const history = await mcp.call('get_order_history', { limit: 1 });
  const usual = history.ok ? (history.data.usual as Usual | undefined) : undefined;
  return {
    greeting: 'Hi, I am Genie. What would you like to eat?',
    usual: usual
      ? { ...usual, label: `Your usual from ${usual.restaurant.name}? (${usualSummary(usual)})` }
      : null,
  };
}

/** The chip: puts the usual in the cart and previews it. Every rule applies, and a yes is needed. */
export async function orderUsual({
  conversation,
  mcp,
  emit = () => {},
}: {
  conversation: Conversation;
  mcp: McpSession;
  emit?: Emit;
}): Promise<TurnResult> {
  const out = recorder(emit);
  conversation.pending = undefined;

  async function put(): Promise<string> {
    const history = await traced(mcp, out, 'get_order_history', { limit: 1 });
    const usual = history.ok ? (history.data.usual as Usual | undefined) : undefined;
    if (!usual) return "You don't have a usual order yet. What would you like?";
    const cart = await mcp.call('view_cart');
    if (cart.ok && (cart.data as unknown as CartView).items.length > 0) {
      return 'Your cart already has something in it. Ask me to clear it first, or to add to it.';
    }
    for (const item of usual.items) {
      const added = await traced(mcp, out, 'add_to_cart', {
        dish_id: item.dish_id,
        quantity: item.qty,
      });
      if (!added.ok) return `I couldn't add ${item.name}. ${added.error.message}`;
      out.data('cart', added.data.cart as CartView);
      conversation.lastDishId = item.dish_id;
    }
    const preview = await traced(mcp, out, 'preview_order');
    if (!preview.ok) return preview.error.message;
    const view = preview.data as unknown as PreviewView;
    conversation.pending = pendingFor(view);
    out.data('preview', view);
    return cardLine('', view);
  }

  out.say(await put());
  remember(conversation, [
    { role: 'user', content: 'My usual, please.' },
    { role: 'assistant', content: out.result.text },
  ]);
  return out.result;
}
