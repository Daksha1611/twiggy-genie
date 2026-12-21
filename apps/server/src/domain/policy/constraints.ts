/** Limits the user set in this request ("under ₹300"), checked in code like the profile. */
import { orderConstraintsSchema, type Allergen, type OrderConstraints } from '@twiggy/shared';
import type { CartLine } from '../types.js';
import { canonicalizeAllergens } from './synonyms.js';

export interface Violation {
  constraint: keyof OrderConstraints;
  message: string;
  dish_ids?: string[];
}

export function constraintViolations(
  input: OrderConstraints,
  cart: { lines: readonly CartLine[]; total: number; etaMin: number },
): Violation[] {
  // A limit we do not know is an error: ignoring it would read as having met it.
  const limits = orderConstraintsSchema.parse(input);
  const found: Violation[] = [];
  const offending = (breaks: (line: CartLine) => boolean) =>
    cart.lines.filter(breaks).map((line) => line.dish.id);
  const flag = (constraint: Violation['constraint'], ids: string[], message: string) => {
    if (ids.length > 0) found.push({ constraint, message, dish_ids: ids });
  };

  if (limits.max_total !== undefined && cart.total > limits.max_total) {
    found.push({
      constraint: 'max_total',
      message: `The total ₹${cart.total} is over the limit of ₹${limits.max_total}.`,
    });
  }
  if (limits.max_eta_min !== undefined && cart.etaMin > limits.max_eta_min) {
    found.push({
      constraint: 'max_eta_min',
      message: `Delivery takes ${cart.etaMin} min, over the limit of ${limits.max_eta_min} min.`,
    });
  }
  if (limits.veg_only) {
    flag(
      'veg_only',
      offending(({ dish }) => dish.dietClass !== 'veg'),
      'Some dishes are not vegetarian.',
    );
  }
  if (limits.exclude_allergens?.length) {
    const { allergens, unrecognised } = canonicalizeAllergens(limits.exclude_allergens);
    if (unrecognised.length > 0) {
      found.push({
        constraint: 'exclude_allergens',
        message: `Cannot check for: ${unrecognised.length} unrecognised allergen name(s).`,
      });
    }
    const avoid = new Set<Allergen>(allergens);
    flag(
      'exclude_allergens',
      offending(
        ({ dish }) =>
          (avoid.size > 0 && dish.allergensUnknown) || dish.allergens.some((a) => avoid.has(a)),
      ),
      `Some dishes may contain ${allergens.join(', ')}.`,
    );
  }
  // Spice limits apply to every dish, the stricter reading.
  const { min_spice: min, max_spice: max } = limits;
  if (min !== undefined) {
    flag(
      'min_spice',
      offending(({ dish }) => dish.spiceLevel < min),
      `Some dishes are milder than spice level ${min}.`,
    );
  }
  if (max !== undefined) {
    flag(
      'max_spice',
      offending(({ dish }) => dish.spiceLevel > max),
      `Some dishes are hotter than spice level ${max}.`,
    );
  }
  return found;
}
