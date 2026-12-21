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
}
