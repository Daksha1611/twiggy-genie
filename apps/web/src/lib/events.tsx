/**
 * The user's live events, on one connection for the whole app. A change made anywhere (this page,
 * another tab, an agent on /mcp) arrives here.
 */
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

export type LiveEvent =
  /** Connected, again or for the first time: anything may have been missed. */
  | { type: 'open' }
  | { type: 'cart_updated' }
  | { type: 'order_status'; order_id: string; status: string };

type Listener = (event: LiveEvent) => void;

const Context = createContext<Set<Listener> | null>(null);

export function EventsProvider({ children }: { children: ReactNode }) {
  const [listeners] = useState(() => new Set<Listener>());

  useEffect(() => {
    const source = new EventSource('/api/stream');
    const tell = (event: LiveEvent) => listeners.forEach((listener) => listener(event));
    source.onopen = () => tell({ type: 'open' });
    source.addEventListener('cart_updated', () => tell({ type: 'cart_updated' }));
    source.addEventListener('order_status', (message) => {
      const data = JSON.parse(message.data) as { order_id: string; status: string };
      tell({ type: 'order_status', ...data });
    });
    return () => source.close();
  }, [listeners]);

  return <Context.Provider value={listeners}>{children}</Context.Provider>;
}

export function useLiveEvents(listener: Listener): void {
  const listeners = useContext(Context);
  const latest = useRef(listener);
  useEffect(() => {
    latest.current = listener;
  });
  useEffect(() => {
    if (!listeners) return;
    const forward: Listener = (event) => latest.current(event);
    listeners.add(forward);
    return () => void listeners.delete(forward);
  }, [listeners]);
}
