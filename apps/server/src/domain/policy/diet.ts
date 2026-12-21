/** jain ⊂ veg ⊂ eggetarian ⊂ nonveg. */
import type { Diet, DietClass } from '@twiggy/shared';

export function dietAllows(
  diet: Diet,
  dish: { dietClass: DietClass; jainFriendly: boolean },
): boolean {
  switch (diet) {
    case 'nonveg':
      return true;
    case 'eggetarian':
      return dish.dietClass === 'veg' || dish.dietClass === 'egg';
    case 'veg':
      return dish.dietClass === 'veg';
    case 'jain':
      return dish.dietClass === 'veg' && dish.jainFriendly;
    default:
      // A diet we do not know allows nothing.
      return false;
  }
}
