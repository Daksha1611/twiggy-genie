/**
 * "Your usual" (PLAN.md section 8.3): the restaurant ordered from at least twice, or failing that
 * the last order if it is under two weeks old. Cancelled orders do not count.
 */
import type { OrderView, Usual } from '@twiggy/shared';

export const USUAL_RECENT_DAYS = 14;

/** `orders` newest first. */
export function findUsual(orders: readonly OrderView[], now: Date): Usual | undefined {
  const byRestaurant = new Map<string, OrderView[]>();
  for (const order of orders) {
    if (order.status === 'CANCELLED') continue;
    const list = byRestaurant.get(order.restaurant.id);
    if (list) list.push(order);
    else byRestaurant.set(order.restaurant.id, [order]);
  }
  // Insertion order is newest first, so a tie goes to the more recent restaurant.
  const groups = [...byRestaurant.values()].sort((a, b) => b.length - a.length);
  let group = groups[0];
  if (!group) return undefined;
  if (group.length < 2) {
    // All are single orders: only the latest one, while it is recent.
    group = byRestaurant.values().next().value!;
    const age = now.getTime() - Date.parse(group[0]!.placed_at);
    if (age > USUAL_RECENT_DAYS * 24 * 60 * 60_000) return undefined;
  }
  const latest = group[0]!;
  return {
    restaurant: latest.restaurant,
    items: latest.items.map(({ dish_id, name, qty }) => ({ dish_id, name, qty })),
    total: latest.total,
    times_ordered: group.length,
  };
}

/** "Chicken Biryani ×1, ₹349". */
export const usualSummary = (usual: Usual) =>
  `${usual.items.map((i) => `${i.name} ×${i.qty}`).join(', ')}, ₹${usual.total}`;
