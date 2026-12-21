/**
 * The data parts of Genie's chat stream (`/api/chat`), for the web app. Each arrives as
 * `data-<key>`; a part with the same id replaces the one before it.
 */
import type { ReconfirmReason } from './constants.js';
import type { CartView, OrderView, PreviewView } from './schemas.js';

export interface ToolEvent {
  id: string;
  name: string;
  args: Record<string, unknown>;
  status: 'running' | 'done' | 'error';
  duration_ms?: number;
  /** One line saying what came back. */
  summary?: string;
}

export interface GenieData {
  /** id: the tool call, so "done" replaces "running". */
  tool: ToolEvent;
  /** id: "cart". */
  cart: CartView;
  /** Show the receipt with a "Yes, place order" button that sends `confirmation_id`. */
  preview: PreviewView;
  /** Nothing is ordered yet: a second button that sends the new `confirmation_id`. */
  reconfirm: {
    confirmation_id: string;
    expires_at: string;
    total: number;
    reasons: ReconfirmReason[];
    message: string;
  };
  order: OrderView;
  question: { question: string; options: string[] };
  /** A button that sends `cancel_order_id`. */
  cancel: { order_id: string; total: number; cancellable_until: string };
  cancelled: { order_id: string };
  /** Every model is used up or down; the same message can be sent again shortly. */
  busy: { message: string };
}

/** One piece of a stored message, in the order it arrived. The cart is not kept: it is live. */
export type ChatPart =
  | { type: 'text'; text: string }
  | { [K in keyof GenieData]: { type: K; data: GenieData[K] } }[keyof GenieData];

export interface ChatMessage {
  role: 'user' | 'assistant';
  parts: ChatPart[];
}

/** `GET /api/chat/history`: one chat, oldest message first. */
export interface ChatHistory {
  conversationId: string | null;
  messages: ChatMessage[];
}

/**
 * Adds an event to the parts of a message, the same way on the server and in the page: text runs
 * together, a finished tool call replaces its running self, and the cart is left out.
 */
export function addChatPart(parts: readonly ChatPart[], event: ChatPart): ChatPart[] {
  const last = parts.at(-1);
  if (event.type === 'text') {
    return last?.type === 'text'
      ? [...parts.slice(0, -1), { type: 'text', text: last.text + event.text }]
      : [...parts, event];
  }
  if (event.type === 'cart') return [...parts];
  if (event.type === 'tool') {
    const at = parts.findIndex((p) => p.type === 'tool' && p.data.id === event.data.id);
    if (at >= 0) return parts.map((p, i) => (i === at ? event : p));
  }
  return [...parts, event];
}
