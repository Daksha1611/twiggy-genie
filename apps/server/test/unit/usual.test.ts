/** Which order counts as "your usual". */
import type { OrderView } from '@twiggy/shared';
import { describe, expect, it } from 'vitest';
import { findUsual, usualSummary } from '../../src/agent/usual.js';

const NOW = new Date('2026-12-21T12:00:00Z');

const order = (restaurant: string, daysAgo: number, over: Partial<OrderView> = {}): OrderView => ({
  order_id: `ord_${restaurant}_${daysAgo}`,
  status: 'DELIVERED',
  restaurant: { id: restaurant, name: `Name ${restaurant}` },
  items: [
    {
      dish_id: `D_${restaurant}_${daysAgo}`,
      name: 'Biryani',
      qty: 1,
      unit_price: 349,
      line_total: 349,
    },
  ],
  subtotal: 349,
  delivery_fee: 0,
  taxes: 0,
  total: 349,
  eta_min: 30,
  placed_at: new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString(),
  cancellable_until: NOW.toISOString(),
  ...over,
});

describe('the usual', () => {
  it('is nothing without orders', () => {
    expect(findUsual([], NOW)).toBeUndefined();
  });

  it('is a restaurant ordered twice, however long ago, with what was had last', () => {
    const usual = findUsual([order('B', 1), order('A', 30), order('A', 60)], NOW);

    expect(usual).toEqual({
      restaurant: { id: 'A', name: 'Name A' },
      items: [{ dish_id: 'D_A_30', name: 'Biryani', qty: 1 }],
      total: 349,
      times_ordered: 2,
    });
    expect(usualSummary(usual!)).toBe('Biryani ×1, ₹349');
  });

  it('is otherwise the last order, only within fourteen days', () => {
    expect(findUsual([order('A', 13), order('B', 20)], NOW)?.restaurant.id).toBe('A');
    expect(findUsual([order('A', 15), order('B', 20)], NOW)).toBeUndefined();
  });

  it('prefers the more frequent, then the more recent', () => {
    const orders = [order('B', 1), order('A', 2), order('B', 3), order('A', 4), order('A', 5)];

    expect(findUsual(orders, NOW)?.restaurant.id).toBe('A');
    expect(findUsual(orders.slice(0, 4), NOW)?.restaurant.id).toBe('B');
  });

  it('ignores cancelled orders', () => {
    const cancelled = order('A', 1, { status: 'CANCELLED' });

    expect(findUsual([cancelled], NOW)).toBeUndefined();
    expect(findUsual([cancelled, order('A', 30)], NOW)).toBeUndefined();
  });
});
