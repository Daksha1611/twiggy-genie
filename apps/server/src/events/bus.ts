/** Events for one user's open pages. Nothing is kept: a page that connects later asks again. */
import type { OrderStatus } from '@twiggy/shared';

export type ServerEvent =
  | { type: 'cart_updated'; data: Record<string, never> }
  | { type: 'order_status'; data: { order_id: string; status: OrderStatus; at: string } };

export interface Subscriber {
  send(event: ServerEvent): void;
  close(): void;
}

export const MAX_STREAMS_PER_USER = 5;

export function createEventBus() {
  const byUser = new Map<string, Set<Subscriber>>();

  function closeUser(userId: string): void {
    for (const subscriber of [...(byUser.get(userId) ?? [])]) subscriber.close();
    byUser.delete(userId);
  }

  return {
    publish(userId: string, event: ServerEvent): void {
      for (const subscriber of byUser.get(userId) ?? []) subscriber.send(event);
    },
    /** Returns how to leave. The oldest stream is closed when a user has too many. */
    subscribe(userId: string, subscriber: Subscriber): () => void {
      const set = byUser.get(userId) ?? new Set();
      byUser.set(userId, set);
      set.add(subscriber);
      if (set.size > MAX_STREAMS_PER_USER) {
        const [oldest] = set;
        set.delete(oldest!);
        oldest!.close();
      }
      return () => {
        set.delete(subscriber);
        if (set.size === 0 && byUser.get(userId) === set) byUser.delete(userId);
      };
    },
    closeUser,
    closeAll(): void {
      for (const userId of [...byUser.keys()]) closeUser(userId);
    },
  };
}

export type EventBus = ReturnType<typeof createEventBus>;
