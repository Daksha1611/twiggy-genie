import type { Allergen, UnsafeReason } from '@twiggy/shared';

/** The user's allergens this dish contains. */
export function matchedAllergens(
  userAllergens: readonly Allergen[],
  dish: { allergens: readonly Allergen[] },
): Allergen[] {
  return userAllergens.filter((allergen) => dish.allergens.includes(allergen));
}

/**
 * A known match comes first. Without one, a dish with missing information is still unsafe for
 * anyone who has any allergy.
 */
export function allergenReason(
  userAllergens: readonly Allergen[],
  dish: { allergens: readonly Allergen[]; allergensUnknown: boolean },
): Extract<UnsafeReason, 'ALLERGEN_CONFLICT' | 'ALLERGEN_INFO_MISSING'> | null {
  if (matchedAllergens(userAllergens, dish).length > 0) return 'ALLERGEN_CONFLICT';
  return userAllergens.length > 0 && dish.allergensUnknown ? 'ALLERGEN_INFO_MISSING' : null;
}
