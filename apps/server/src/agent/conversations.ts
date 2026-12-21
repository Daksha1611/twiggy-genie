/**
 * What Genie remembers of a chat. It is kept by the server, in memory, so a browser cannot write
 * itself a history or a pending confirmation. A restart forgets it; the cart and orders, which are
 * what matter, are in the database.
 */
import type { ModelMessage } from 'ai';

/** Something waiting for the human's yes. */
export type Pending =
  | {
      kind: 'order';
      confirmationId: string;
      total: number;
      /** ISO time. */
      expiresAt: string;
    }
  | { kind: 'cancel'; orderId: string };

export interface Conversation {
  /** Past turns, oldest first. Kept whole, so a tool call is never parted from its result. */
  turns: ModelMessage[][];
  /**
   * Set by the turn that showed it to the user, and cleared by the next message whatever it says:
   * a "yes" later in the chat answers something else.
   */
  pending?: Pending;
  /** The last turn ended with a question, so this message is its answer. */
  asked?: boolean;
  /** The dish last added or changed, for "make it two". */
  lastDishId?: string;
  /** True while a turn is running; one at a time. */
  busy: boolean;
  touched: number;
}

export const MAX_TURNS = 8;
const MAX_CONVERSATIONS = 500;
const IDLE_MS = 2 * 60 * 60_000;

export const newConversation = (): Conversation => ({
  turns: [],
  busy: false,
  touched: Date.now(),
});

export function remember(conversation: Conversation, turn: ModelMessage[]): void {
  conversation.turns.push(turn);
  if (conversation.turns.length > MAX_TURNS) conversation.turns.shift();
}

export function createConversations() {
  const all = new Map<string, Conversation>();
  return {
    /** A user's own conversation by their id for it, made if new. */
    get(userId: string, conversationId: string): Conversation {
      const key = `${userId}:${conversationId}`;
      const now = Date.now();
      let found = all.get(key);
      if (found && !found.busy && now - found.touched > IDLE_MS) found = undefined;
      const conversation = found ?? newConversation();
      conversation.touched = now;
      // Re-inserting keeps the map in order of last use, so the first key is the oldest.
      all.delete(key);
      all.set(key, conversation);
      if (all.size > MAX_CONVERSATIONS) all.delete(all.keys().next().value!);
      return conversation;
    },
  };
}
