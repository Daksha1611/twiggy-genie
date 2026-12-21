/**
 * Chats in the database, so they survive a restart. Every query names the user, so one user can
 * never read or continue another's chat, whatever id they send.
 */
import { addChatPart, type ChatHistory, type ChatMessage, type ChatPart } from '@twiggy/shared';
import type { ModelMessage } from 'ai';
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { conversations, messages } from '../db/schema.js';
import { MAX_TURNS, type Conversation } from './conversations.js';

/** The most messages the chat page is sent back. */
const SHOWN_MESSAGES = 100;

/** Postgres cannot store a NUL character, and one must not lose the whole turn. */
const storable = <T>(value: T): T =>
  JSON.parse(JSON.stringify(value).replaceAll('\\u0000', '')) as T;

export function createChatStore(db: Db) {
  const running = new Set<string>();

  return {
    /** One turn at a time in a chat. Returns how to let go, or null while another turn runs. */
    lock(userId: string, clientId: string): (() => void) | null {
      const key = `${userId}:${clientId}`;
      if (running.has(key)) return null;
      running.add(key);
      return () => running.delete(key);
    },

    /** The user's chat of that name, made if new. */
    async open(
      userId: string,
      clientId: string,
    ): Promise<{ id: string; conversation: Conversation }> {
      const [row] = await db
        .insert(conversations)
        .values({ userId, clientId })
        .onConflictDoUpdate({
          target: [conversations.userId, conversations.clientId],
          set: { updatedAt: new Date() },
        })
        .returning({ id: conversations.id, state: conversations.state });
      const turns = await db
        .select({ model: messages.model })
        .from(messages)
        .where(and(eq(messages.conversationId, row!.id), isNotNull(messages.model)))
        .orderBy(desc(messages.id))
        .limit(MAX_TURNS);
      return {
        id: row!.id,
        conversation: {
          ...(row!.state as Partial<Conversation>),
          turns: turns.reverse().map((turn) => turn.model as ModelMessage[]),
        },
      };
    },

    /** Keeps what a turn said and did, and what the next one needs. */
    async save(
      id: string,
      conversation: Conversation,
      record: { said: string; parts: ChatPart[]; turn?: ModelMessage[] },
    ): Promise<void> {
      // The turns are not state: they are the messages.
      const state: Partial<Conversation> = { ...conversation };
      delete state.turns;
      const text = record.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('');
      await db.transaction(async (tx) => {
        await tx
          .update(conversations)
          .set({ state: storable(state), updatedAt: new Date() })
          .where(eq(conversations.id, id));
        await tx.insert(messages).values([
          {
            conversationId: id,
            role: 'user' as const,
            content: record.said,
            parts: storable([{ type: 'text', text: record.said }]),
          },
          {
            conversationId: id,
            role: 'assistant' as const,
            content: storable(text),
            parts: storable(record.parts),
            model: record.turn ? storable(record.turn) : null,
          },
        ]);
      });
    },

    async history(userId: string, clientId?: string): Promise<ChatHistory> {
      const [chat] = await db
        .select({ id: conversations.id, clientId: conversations.clientId })
        .from(conversations)
        .where(
          and(
            eq(conversations.userId, userId),
            clientId ? eq(conversations.clientId, clientId) : undefined,
          ),
        )
        .orderBy(desc(conversations.updatedAt))
        .limit(1);
      if (!chat) return { conversationId: clientId ?? null, messages: [] };
      const rows = await db
        .select({ role: messages.role, parts: messages.parts })
        .from(messages)
        .where(eq(messages.conversationId, chat.id))
        .orderBy(desc(messages.id))
        .limit(SHOWN_MESSAGES);
      return { conversationId: chat.clientId, messages: rows.reverse() as ChatMessage[] };
    },
  };
}

/** Collects the events of a turn into the parts that are stored. */
export function recordParts() {
  let parts: ChatPart[] = [];
  return {
    get parts() {
      return parts;
    },
    add(event: ChatPart): void {
      parts = addChatPart(parts, event);
    },
  };
}
