/**
 * "Swap it for something less spicy", decided by code so that it comes out the same whichever model
 * is answering: another dish that is milder, from the same restaurant; a milder version of the same
 * dish only when nothing else will do.
 */
import type { DishView, OrderConstraints } from '@twiggy/shared';
import { CURRY_NAMES, DESSERT_NAMES, RICE_NAMES, tokenize } from '../domain/search/words.js';

/** "Paneer Tikka (Large)" and "Paneer Tikka (Special)" are one dish. */
export const baseName = (name: string) =>
  name
    .replace(/(\s*\([^)]*\))+\s*$/, '')
    .trim()
    .toLowerCase();

function kind(name: string): 'dessert' | 'rice' | 'curry' | 'noodles' | 'other' {
  const words = tokenize(name).join(' ');
  if (DESSERT_NAMES.test(words)) return 'dessert';
  if (RICE_NAMES.test(words)) return 'rice';
  if (CURRY_NAMES.test(words)) return 'curry';
  return /\bnoodles?\b/.test(words) ? 'noodles' : 'other';
}

export interface Swapped {
  dish_id: string;
  name: string;
  spice_level: number;
  unit_price: number;
}

/** Whether a dish on the menu can take the place of `current`, at all. */
export function fits(
  dish: DishView,
  current: Swapped,
  constraints: OrderConstraints = {},
): boolean {
  return (
    dish.safe_for_you &&
    dish.is_available &&
    dish.spice_level < current.spice_level &&
    // A sweet is no replacement for a meal, however mild.
    (kind(dish.name) !== 'dessert' || kind(current.name) === 'dessert') &&
    (!constraints.veg_only || dish.diet_class === 'veg') &&
    (constraints.min_spice === undefined || dish.spice_level >= constraints.min_spice) &&
    (constraints.max_spice === undefined || dish.spice_level <= constraints.max_spice)
  );
}

/**
 * The milder dishes of a menu, best first: `different` ones, and `variants` of the same dish.
 * A dish of the same kind (rice for rice) comes before others, then the better rated, then the
 * nearer in price.
 */
export function milderChoices(
  menu: readonly DishView[],
  current: Swapped,
  inCart: ReadonlySet<string>,
  constraints: OrderConstraints = {},
): { different: DishView[]; variants: DishView[] } {
  const sameKind = (d: DishView) => Number(kind(d.name) === kind(current.name));
  const away = (d: DishView) => Math.abs(d.price - current.unit_price);
  const candidates = menu
    .filter((d) => !inCart.has(d.id) && fits(d, current, constraints))
    .sort(
      (a, b) =>
        sameKind(b) - sameKind(a) ||
        b.rating - a.rating ||
        away(a) - away(b) ||
        a.id.localeCompare(b.id),
    );
  const same = (d: DishView) => baseName(d.name) === baseName(current.name);
  return { different: candidates.filter((d) => !same(d)), variants: candidates.filter(same) };
}
