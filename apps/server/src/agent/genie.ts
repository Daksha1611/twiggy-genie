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
  OrderView,
  PlaceOutput,
  PreviewView,
  ProfileOutput,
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
import { forModel, summarize } from './compact.js';
import { confirmIntent } from './confirmIntent.js';
import { remember, type Conversation, type Pending } from './conversations.js';
import { BUSY_MESSAGE, GenieBusyError, PROVIDER_OPTIONS } from './llm.js';
import { GENIE_TOOLS, withoutBlanks, type McpResult, type McpSession } from './mcpBridge.js';
import { systemPrompt } from './prompt.js';
import { usualSummary } from './usual.js';

export const MAX_STEPS = 8;
const MAX_OUTPUT_TOKENS = 1024;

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
}

/** Passes events on and keeps what the turn said and did. */
function recorder(emit: Emit) {
  const result: TurnResult = { text: '', tools: [], asked: false };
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
}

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

/** What the model reads for a search, or anything else, plus what to do with it in Genie. */
const GENIE_NOTES: Partial<Record<ToolName, string>> = {
  preview_order:
    ' In this chat you do not place orders: after the preview, ask the user to reply "yes" or tap Yes.',
};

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
): ToolSet {
  async function run(name: ToolName, input: unknown, id: string): Promise<McpResult> {
    if (turn.question && CHANGES.includes(name)) return waiting();
    let args = withoutBlanks(input);
    if (name === 'preview_order') args = withoutBudgetLimit(args, user.budget, user.said);
    const result = await traced(mcp, out, name, args, id);
    if (!result.ok || (name === 'search_restaurants' && result.data.match !== 'exact')) {
      turn.blocked = true;
    }
    if (CART_CHANGES.includes(name) && result.ok) {
      out.data('cart', (result.data as { cart: CartView }).cart);
      // A preview made before the change no longer matches the cart.
      turn.pending = undefined;
      turn.preview = undefined;
      if (typeof args.dish_id === 'string' && name !== 'remove_from_cart' && args.quantity !== 0) {
        conversation.lastDishId = args.dish_id;
      }
    }
    if (name === 'preview_order' && result.ok) {
      const preview = result.data as unknown as PreviewView;
      turn.preview = preview;
      turn.pending = {
        kind: 'order',
        confirmationId: preview.confirmation_id,
        total: preview.total,
        expiresAt: preview.expires_at,
      };
      out.data('preview', preview);
    }
    return result;
  }

  const tools: ToolSet = {};
  for (const listed of mcp.tools) {
    const name = GENIE_TOOLS.find((allowed) => allowed === listed.name);
    if (!name) continue;
    const schema = { ...listed.inputSchema };
    delete schema.$schema;
    tools[name] = dynamicTool({
      description: (listed.description ?? '') + (GENIE_NOTES[name] ?? ''),
      inputSchema: jsonSchema(schema),
      execute: (input, { toolCallId }) => run(name, input, toolCallId),
      toModelOutput: ({ output }) => ({
        type: 'json',
        value: forModel(name, output as McpResult) as never,
      }),
    });
  }

  /** A tool of Genie's own, shown in the trace like the others. */
  const local = (id: string, name: string, args: Record<string, unknown>, summary: string) =>
    out.tool({ id, name, args, status: 'done', duration_ms: 0, summary });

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
      turn.question = { question: question.slice(0, 300), options: options.slice(0, 4) };
      turn.pending = undefined;
      out.result.asked = true;
      out.data('question', turn.question);
      local(toolCallId, 'ask_user', turn.question, question.slice(0, 100));
      return { asked: true };
    },
  });

  tools.request_cancel = tool({
    description:
      'When the user wants to cancel an order: shows them a cancel button. It cancels nothing; they must say yes. Without order_id, the latest order.',
    inputSchema: z.object({ order_id: z.string().optional() }),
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
      turn.pending = { kind: 'cancel', orderId: order.order_id };
      turn.preview = undefined;
      out.data('cancel', {
        order_id: order.order_id,
        total: order.total,
        cancellable_until: order.cancellable_until,
      });
      local(toolCallId, 'request_cancel', args, `waiting for a yes to cancel ${order.order_id}`);
      return { next: 'Ask the user to reply "yes" to cancel, or tap the button.' };
    },
  });

  return tools;
}

const previewLine = (preview: PreviewView) =>
  `${preview.items.map((i) => `${i.name} ×${i.qty}`).join(', ')} from ${preview.restaurant.name}: ₹${preview.total}, about ${preview.eta_min} min. Reply "yes" or tap Yes to place it.` +
  (preview.requires_reconfirm ? ' I will ask you to confirm twice.' : '');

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

/** Cart and, at the start of a chat, the usual order: what the model should know before acting. */
async function knownState(mcp: McpSession, conversation: Conversation) {
  const known: ModelMessage[] = [];
  if (conversation.turns.length === 0) {
    const history = await mcp.call('get_order_history', { limit: 1 });
    const usual = history.ok ? (history.data.usual as Usual | undefined) : undefined;
    if (usual) known.push(...asToolResult('get_order_history', { usual }));
  }
  const cart = await mcp.call('view_cart');
  if (cart.ok) known.push(...asToolResult('view_cart', forModel('view_cart', cart)));
  const items = cart.ok ? (cart.data as unknown as CartView).items : [];
  return { messages: known, cartEmpty: items.length === 0 };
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
  if (armed && !expired && confirmIntent(message, armed.kind)) {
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

  const turn: TurnState = { answering: false };
  let failure: unknown;
  let responses: ModelMessage[] = [];
  try {
    const known = await knownState(mcp, conversation);
    turn.answering = conversation.asked === true && known.cartEmpty;
    const stream = streamText({
      model,
      instructions: systemPrompt(profile.data as unknown as ProfileOutput, conversation.lastDishId),
      messages: [...conversation.turns.flat(), user, ...known.messages],
      tools: toolsFor(mcp, conversation, turn, out, {
        budget: (profile.data as unknown as ProfileOutput).budget,
        said: [...conversation.turns.flat(), user]
          .flatMap((m) => (m.role === 'user' && typeof m.content === 'string' ? [m.content] : []))
          .join('\n'),
      }),
      stopWhen: [isStepCount(MAX_STEPS), () => turn.question !== undefined],
      // The model wrapper does the retrying and falling back.
      maxRetries: 0,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      providerOptions: PROVIDER_OPTIONS,
      abortSignal: signal,
      onError: () => {},
    });
    let newStep = false;
    for await (const part of stream.stream) {
      if (part.type === 'start-step') newStep = true;
      else if (part.type === 'text-delta' && part.text) {
        if (newStep && out.result.text) out.say('\n');
        newStep = false;
        out.say(part.text);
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
  } catch (error) {
    failure ??= error;
  }

  const spoken = out.result.text.length;
  if (failure) {
    const busy = GenieBusyError.isInstance(failure);
    const { name, message: why = '' } = failure as Error;
    if (!busy) console.error('Genie turn failed:', name, why.slice(0, 200));
    // A failure after the preview or question was ready lost only the model's wording of it.
    if (busy || !(turn.preview || turn.question)) {
      out.paragraph(busy ? BUSY_MESSAGE : 'Something went wrong. Please try again.');
    }
  }
  // The question, or what is being confirmed, is said even if the model did not say it.
  if (turn.question) {
    const { question, options } = turn.question;
    if (!out.result.text.includes(question)) out.paragraph(question);
    // Said in words too, for someone typing or listening rather than tapping a chip.
    const unsaid = options.filter((option) => !out.result.text.includes(option));
    if (unsaid.length > 0) out.paragraph(options.map((o) => `- ${o}`).join('\n'));
  } else if (turn.preview) {
    const said = out.result.text.replaceAll(',', '');
    if (!said.includes(String(turn.preview.total))) out.paragraph(previewLine(turn.preview));
  } else if (!out.result.text.trim()) {
    out.say("I couldn't finish that. Please try saying it another way.");
  }

  conversation.pending = turn.question ? undefined : turn.pending;
  conversation.asked = turn.question !== undefined;
  const added = out.result.text.slice(failure ? 0 : spoken).trim();
  remember(conversation, [
    user,
    ...responses,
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
    conversation.pending = {
      kind: 'order',
      confirmationId: view.confirmation_id,
      total: view.total,
      expiresAt: view.expires_at,
    };
    out.data('preview', view);
    return previewLine(view);
  }

  out.say(await put());
  remember(conversation, [
    { role: 'user', content: 'My usual, please.' },
    { role: 'assistant', content: out.result.text },
  ]);
  return out.result;
}
