/**
 * What Genie remembers of a chat. The server keeps it (see `chatStore.ts`), so a browser cannot
 * write itself a history or a pending confirmation.
 */
import type { GenieData, OrderConstraints } from '@twiggy/shared';
import type { ModelMessage } from 'ai';

/** Something waiting for the human's yes. */
export type Pending =
  | {
      kind: 'order';
      confirmationId: string;
      total: number;
      /** ISO time. */
      expiresAt: string;
      /** The card that showed it, to show again if the answer is unclear. */
      card?:
        | { type: 'preview'; data: GenieData['preview'] }
        | { type: 'reconfirm'; data: GenieData['reconfirm'] };
    }
  | { kind: 'cancel'; orderId: string; card?: { type: 'cancel'; data: GenieData['cancel'] } };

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
  /** The limits of the last preview, kept for the next one once the words are trimmed away. */
  constraints?: OrderConstraints;
  /** Restaurant and dish names the tools have given, so that replies spell them as they are. */
  names?: string[];
  /** And the prices, so that a question cannot quote one no tool gave. */
  prices?: number[];
}

export const MAX_TURNS = 8;

export const newConversation = (): Conversation => ({ turns: [] });

export function remember(conversation: Conversation, turn: ModelMessage[]): void {
  conversation.turns.push(turn);
  if (conversation.turns.length > MAX_TURNS) conversation.turns.shift();
}
