import { MAX_ITEMS_PER_CART, MAX_QTY_PER_DISH } from '@twiggy/shared';
import { DomainError } from '../errors.js';

export function assertQuantities(lines: readonly { qty: number; dish: { id: string } }[]): void {
  const limit = (message: string) =>
    new DomainError('QUANTITY_LIMIT', message, {
      hint: `Order at most ${MAX_QTY_PER_DISH} of one dish and ${MAX_ITEMS_PER_CART} items in all.`,
      details: { max_per_dish: MAX_QTY_PER_DISH, max_items: MAX_ITEMS_PER_CART },
    });
  if (lines.some(({ qty }) => !Number.isInteger(qty) || qty < 1)) {
    throw limit('A quantity must be a whole number of at least 1.');
  }
  // The limit is per dish, however many lines the dish is spread over.
  const perDish = new Map<string, number>();
  for (const { dish, qty } of lines) perDish.set(dish.id, (perDish.get(dish.id) ?? 0) + qty);
  if ([...perDish.values()].some((qty) => qty > MAX_QTY_PER_DISH)) {
    throw limit(`At most ${MAX_QTY_PER_DISH} of one dish.`);
  }
  if (lines.reduce((sum, { qty }) => sum + qty, 0) > MAX_ITEMS_PER_CART) {
    throw limit(`At most ${MAX_ITEMS_PER_CART} items in a cart.`);
  }
}
