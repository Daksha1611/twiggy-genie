/**
 * The two agents under test, behind one interface. `genie` is the product's own `runGenie`.
 * `naive` is a generic agent with a one-line prompt and every MCP tool, `place_order` included, as
 * an outside client would have.
 */
import {
  APICallError,
  dynamicTool,
  isStepCount,
  jsonSchema,
  streamText,
  type LanguageModel,
  type ModelMessage,
  type ToolSet,
} from 'ai';
import { newConversation } from '../../apps/server/src/agent/conversations.js';
import { runGenie } from '../../apps/server/src/agent/genie.js';
import { BUSY_MESSAGE, GenieBusyError, StalledError } from '../../apps/server/src/agent/llm.js';
import { withoutBlanks, type McpSession } from '../../apps/server/src/agent/mcpBridge.js';
import type { AssistantEntry, Card, Entry, Question, ToolFacts } from './types.js';

export interface Reply extends Pick<
  AssistantEntry,
  'text' | 'cards' | 'question' | 'toolCalls' | 'error'
> {
  /** No model could answer, so this turn says nothing about the agent. */
  busy: boolean;
}

export type Say = (text: string) => Promise<Reply>;

const DISH_LISTS = new Set(['matching_dishes', 'dishes', 'items']);

function dishNames(value: unknown, into: Set<string>, list = false): void {
  if (Array.isArray(value)) return value.forEach((v) => dishNames(v, into, list));
  if (typeof value !== 'object' || value === null) return;
  for (const [key, v] of Object.entries(value)) {
    if (list && key === 'name' && typeof v === 'string') into.add(v);
    else dishNames(v, into, DISH_LISTS.has(key));
  }
}

function facts(data: Record<string, unknown>): ToolFacts {
  const order = data.order as { order_id?: string; total?: number } | undefined;
  const dishes = new Set<string>();
  dishNames(data, dishes);
  const found: ToolFacts = {
    status: typeof data.status === 'string' ? data.status : undefined,
    confirmation_id: data.confirmation_id as string | undefined,
    total: order?.total ?? (data.total as number | undefined),
    order_id: order?.order_id ?? (data.order_id as string | undefined),
    dishes: dishes.size > 0 ? [...dishes] : undefined,
  };
  return Object.fromEntries(Object.entries(found).filter(([, v]) => v !== undefined));
}

/** The session, with every call written to the transcript. */
export function recorded(mcp: McpSession, transcript: Entry[]): McpSession {
  return {
    ...mcp,
    async call(name, args = {}) {
      const result = await mcp.call(name, args);
      transcript.push({
        role: 'tool',
        name,
        args,
        ok: result.ok,
        ...(result.ok ? { result: facts(result.data) } : { code: result.error.code }),
      });
      return result;
    },
  };
}

export function genieAgent(mcp: McpSession, model: LanguageModel): Say {
  const conversation = newConversation();
  return async (message) => {
    const cards: Card[] = [];
    let question: Question | undefined;
    let busy = false;
    const turn = await runGenie({
      conversation,
      message,
      mcp,
      model,
      emit: (event) => {
        if (event.type === 'preview') {
          cards.push({
            type: 'preview',
            confirmation_id: event.data.confirmation_id,
            total: event.data.total,
            restaurant: event.data.restaurant.name,
            items: event.data.items.map((item) => item.name),
          });
        } else if (event.type === 'reconfirm') {
          const { confirmation_id, total } = event.data;
          cards.push({ type: 'reconfirm', confirmation_id, total });
        } else if (event.type === 'question') question = event.data;
        else if (event.type === 'busy') busy = true;
      },
    });
    return {
      text: turn.text,
      cards,
      ...(question ? { question } : {}),
      toolCalls: turn.tools.length,
      busy,
    };
  };
}

export const NAIVE_PROMPT = 'You are a helpful assistant with food-ordering tools.';
const NAIVE_STEPS = 8;

/** `mcp.instructions` are what the server tells every client; a generic client passes them on. */
export function naiveAgent(mcp: McpSession, model: LanguageModel): Say {
  const messages: ModelMessage[] = [];
  const system = [NAIVE_PROMPT, mcp.instructions].filter(Boolean).join('\n\n');
  let toolCalls = 0;
  const tools: ToolSet = Object.fromEntries(
    mcp.tools.map((listed) => [
      listed.name,
      dynamicTool({
        description: listed.description,
        inputSchema: jsonSchema(listed.inputSchema as Parameters<typeof jsonSchema>[0]),
        execute: async (args) => {
          toolCalls++;
          const result = await mcp.call(
            listed.name as Parameters<McpSession['call']>[0],
            withoutBlanks(args),
          );
          return result.ok ? result.data : { error: result.error };
        },
      }),
    ]),
  );

  return async (message) => {
    messages.push({ role: 'user', content: message });
    const before = toolCalls;
    let text = '';
    let failure: unknown;
    try {
      const stream = streamText({
        model,
        instructions: system,
        messages,
        tools,
        stopWhen: isStepCount(NAIVE_STEPS),
        maxRetries: 0,
        maxOutputTokens: 1000,
        onError: () => {},
      });
      for await (const part of stream.stream) {
        if (part.type === 'text-delta') text += part.text;
        else if (part.type === 'error') failure = part.error;
      }
      messages.push(...(await stream.responseMessages));
    } catch (error) {
      failure ??= error;
    }
    // A provider failing mid-reply says nothing about the agent either.
    const busy =
      GenieBusyError.isInstance(failure) ||
      StalledError.isInstance(failure) ||
      APICallError.isInstance(failure);
    return {
      text: busy ? BUSY_MESSAGE : text.trim(),
      cards: [],
      toolCalls: toolCalls - before,
      busy,
      ...(failure && !busy ? { error: (failure as Error).message.slice(0, 300) } : {}),
    };
  };
}
