/**
 * When each step of an order is due, worked out from the time it was placed alone, so steps missed
 * while the server was down are made up with the times they should have had.
 *
 * Two clocks, on purpose. Until cooking starts, the order waits a fixed number of real seconds, the
 * cancel window, which `SIM_SPEED` does not change: a user or an agent needs the same time to change
 * their mind however fast the delivery is simulated. Cooking and travel then run at `SIM_SPEED`.
 */
import type { OrderStatus } from '@twiggy/shared';

/** The restaurant takes the order this far into the cancel window: 30 s of the default 120. */
export const ACCEPT_AT_SHARE = 1 / 4;

export interface Timing {
  /** Simulated seconds that pass in one real second, once cooking has started. */
  speed: number;
  /** Real seconds after placing during which the order can still be cancelled. */
  cancelWindowS: number;
}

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

/** Real seconds after placing at which each status of `SEQUENCE` begins. */
function offsets(
  { prep_min = 0, travel_min = 0 }: Record<string, number>,
  { speed, cancelWindowS }: Timing,
): number[] {
  const out = cancelWindowS + (prep_min * 60) / speed;
  return [0, cancelWindowS * ACCEPT_AT_SHARE, cancelWindowS, out, out + (travel_min * 60) / speed];
}

/** When the order stops being cancellable, and cooking starts. */
export function cancellableUntil(placedAt: Date, { cancelWindowS }: Timing): Date {
  return new Date(placedAt.getTime() + cancelWindowS * 1000);
}

/** The steps an order should have taken by `now` and has not. */
export function dueSteps(order: Scheduled, now: Date, timing: Timing): Step[] {
  const done = SEQUENCE.indexOf(order.status);
  if (done < 0) return [];
  const starts = offsets(order.etaBreakdown, timing);
  return SEQUENCE.slice(done + 1).flatMap((to, i) => {
    const at = new Date(order.placedAt.getTime() + starts[done + 1 + i]! * 1000);
    return at <= now ? [{ from: SEQUENCE[done + i]!, to, at }] : [];
  });
}

/**
 * Minutes of cooking and travel left, in the order's own minutes. The whole of both is left while
 * the cancel window is open.
 */
export function minutesLeft(order: Scheduled, now: Date, timing: Timing): number | null {
  if (order.status === 'CANCELLED') return null;
  if (order.status === 'DELIVERED') return 0;
  const { prep_min = 0, travel_min = 0 } = order.etaBreakdown;
  const sinceCooking = (now.getTime() - cancellableUntil(order.placedAt, timing).getTime()) / 1000;
  const passed = Math.max(0, sinceCooking) * timing.speed;
  return Math.max(0, Math.ceil(((prep_min + travel_min) * 60 - passed) / 60));
}
