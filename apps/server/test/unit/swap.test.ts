import type { DishView } from '@twiggy/shared';
import { describe, expect, it } from 'vitest';
import { baseName, milderChoices, type Swapped } from '../../src/agent/swap.js';

const dish = (id: string, name: string, spice_level: number, over: Partial<DishView> = {}) =>
  ({
    id,
    name,
    spice_level,
    price: 200,
    rating: 4,
    diet_class: 'veg',
    safe_for_you: true,
    is_available: true,
    ...over,
  }) as DishView;

const current: Swapped = {
  dish_id: 'D1',
  name: 'Paneer Butter Masala (Regular)',
  spice_level: 4,
  unit_price: 200,
};
const ids = (dishes: DishView[]) => dishes.map((d) => d.id);
const choose = (menu: DishView[], constraints = {}) =>
  milderChoices(menu, current, new Set(['D1']), constraints);

describe('a milder dish', () => {
  it('is one name whatever its size or style', () => {
    expect(baseName('Paneer Tikka (Large)')).toBe(baseName('Paneer Tikka (Special)'));
    expect(baseName('Fish Fry (Coastal) (Combo)')).toBe('fish fry');
  });

  it('keeps other dishes apart from versions of the same one', () => {
    const { different, variants } = choose([
      dish('V', 'Paneer Butter Masala (Large)', 1),
      dish('K', 'Veg Korma', 2),
    ]);
    expect(ids(different)).toEqual(['K']);
    expect(ids(variants)).toEqual(['V']);
  });

  it('puts the same kind of dish first', () => {
    const { different } = choose([
      dish('R', 'Lemon Rice', 1, { rating: 4.9 }),
      dish('K', 'Veg Korma', 2, { rating: 3.5 }),
    ]);
    expect(ids(different)).toEqual(['K', 'R']);
  });

  it('is milder, safe, to be had, and not a sweet for a meal', () => {
    const { different } = choose([
      dish('same', 'Palak Curry', 4),
      dish('unsafe', 'Cashew Korma', 1, { safe_for_you: false }),
      dish('gone', 'Dal Korma', 1, { is_available: false }),
      dish('sweet', 'Gulab Jamun', 0),
    ]);
    expect(different).toEqual([]);
  });

  it('keeps the limits the user stated', () => {
    const menu = [dish('E', 'Egg Curry', 1, { diet_class: 'egg' }), dish('K', 'Veg Korma', 3)];
    expect(ids(choose(menu, { veg_only: true }).different)).toEqual(['K']);
    expect(ids(choose(menu, { max_spice: 2 }).different)).toEqual(['E']);
  });
});
