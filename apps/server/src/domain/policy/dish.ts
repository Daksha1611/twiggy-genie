/** Whether one dish is safe for one user. */
import type { UnsafeReason } from '@twiggy/shared';
import { DomainError } from '../errors.js';
import { safeLabel } from '../labels.js';
import type { Dish, Profile } from '../types.js';
import { allergenReason, matchedAllergens } from './allergens.js';
import { dietAllows } from './diet.js';

export function unsafeReasons(
  profile: Pick<Profile, 'diet' | 'allergens'>,
  dish: Dish,
): UnsafeReason[] {
  const allergen = allergenReason(profile.allergens, dish);
  return [
    ...(dietAllows(profile.diet, dish) ? [] : (['DIET_CONFLICT'] as const)),
    ...(allergen ? [allergen] : []),
  ];
}

export function assertDishSafe(profile: Pick<Profile, 'diet' | 'allergens'>, dish: Dish): void {
  const reasons = unsafeReasons(profile, dish);
  const [first] = reasons;
  if (!first) return;

  const name = safeLabel(dish.nameSafe, `Dish ${dish.id}`);
  const matched = matchedAllergens(profile.allergens, dish);
  const message = {
    DIET_CONFLICT: `${name} is not allowed on a ${profile.diet} diet.`,
    ALLERGEN_CONFLICT: `${name} contains ${matched.join(', ')}.`,
    ALLERGEN_INFO_MISSING: `${name} has no allergen information, so it is not safe with an allergy.`,
  }[first];
  throw new DomainError(first, message, {
    hint: 'Choose a different dish. search_restaurants lists only dishes that are safe.',
    details: { dish_id: dish.id, reasons, allergens: matched },
  });
}

/**
 * The same rule for a dish someone else chose, as in a group order. The caller learns only that it
 * cannot be ordered: not whether it is their diet or an allergy, nor which.
 */
export function assertDishSuitsEater(eater: Pick<Profile, 'diet' | 'allergens'>, dish: Dish): void {
  const [first] = unsafeReasons(eater, dish);
  if (!first) return;
  const name = safeLabel(dish.nameSafe, `Dish ${dish.id}`);
  throw new DomainError('GROUP_ITEM_UNSUITABLE', `${name} no longer suits someone who chose it.`, {
    hint: 'Ask whoever chose it to remove it, then review the order again.',
    details: { dish_id: dish.id },
    auditAs: first === 'DIET_CONFLICT' ? 'BLOCKED_DIET' : 'BLOCKED_ALLERGEN',
  });
}
