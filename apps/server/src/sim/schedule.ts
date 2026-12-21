/**
 * When each step of an order is due, worked out from the time it was placed alone, so steps missed
 * while the server was down are made up with the times they should have had.
 */
import type { OrderStatus } from '@twiggy/shared';

/** Seconds of an order's own time before the restaurant takes it, and before cooking starts. */
export const ACCEPT_AFTER_S = 30;
export const PREPARE_AFTER_S = 60;

export interface Scheduled {
  status: OrderStatus;
  placedAt: Date;
  etaBreakdown: Record<string, number>;
}

export interface Step {
  from: OrderStatus;
  to: OrderStatus;
  at: Date;
}

const SEQUENCE: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

/** Seconds after placing at which each status of `SEQUENCE` begins. */
function offsets({ prep_min = 0, travel_min = 0 }: Record<string, number>): number[] {
  const preparing = ACCEPT_AFTER_S + PREPARE_AFTER_S;
  const out = preparing + prep_min * 60;
  return [0, ACCEPT_AFTER_S, preparing, out, out + travel_min * 60];
}

/** The steps an order should have taken by `now` and has not. */
export function dueSteps(order: Scheduled, now: Date, speed: number): Step[] {
  const done = SEQUENCE.indexOf(order.status);
  if (done < 0) return [];
  const starts = offsets(order.etaBreakdown);
  return SEQUENCE.slice(done + 1).flatMap((to, i) => {
    const at = new Date(order.placedAt.getTime() + (starts[done + 1 + i]! * 1000) / speed);
    return at <= now ? [{ from: SEQUENCE[done + i]!, to, at }] : [];
  });
}

/** Minutes of the order's own time left. */
export function minutesLeft(order: Scheduled, now: Date, speed: number): number | null {
  if (order.status === 'CANCELLED') return null;
  if (order.status === 'DELIVERED') return 0;
  const passed = ((now.getTime() - order.placedAt.getTime()) / 1000) * speed;
  return Math.max(0, Math.ceil((offsets(order.etaBreakdown).at(-1)! - passed) / 60));
}
