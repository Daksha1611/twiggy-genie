/**
 * The policy engine. Every step that changes state goes through `changeCart` or `evaluateCart`,
 * whoever the caller is.
 */
import type { EtaBreakdown, OrderConstraints, ReconfirmReason, SafetyCheck } from '@twiggy/shared';
import { restaurantClosedError } from '../closed.js';
import { DomainError } from '../errors.js';
import { estimateEta } from '../eta.js';
import { openState } from '../hours.js';
import { priceOrder, reconfirmReasons, type Price } from '../pricing.js';
import type { CartLine, CatalogEntry, Dish, Profile, Restaurant } from '../types.js';
import { constraintViolations } from './constraints.js';
import { assertDishSafe, assertDishSuitsEater } from './dish.js';
import { assertQuantities } from './quantity.js';

export { assertDishSafe, unsafeReasons } from './dish.js';

interface Context {
  profile: Profile;
  restaurant: Restaurant;
  now: Date;
  /** Used to suggest open alternatives when the restaurant is closed. */
  catalog?: readonly CatalogEntry[];
}

/** The restaurant delivers to this user and is taking orders. */
export function assertOrderable(context: Context): void {
  const { profile, restaurant, now } = context;
  if (restaurant.city !== profile.city) {
    throw new DomainError(
      'RESTAURANT_NOT_IN_YOUR_CITY',
      `This restaurant is in ${restaurant.city} and does not deliver to ${profile.city}.`,
      {
        hint: `Search again; results are limited to ${profile.city}.`,
        details: { restaurant_id: restaurant.id },
      },
    );
  }
  if (!openState(restaurant, now).is_open) throw restaurantClosedError(context);
}

function assertDishOrderable(context: Context, dish: Dish, eaters?: CartLine['eaters']): void {
  if (dish.restaurantId !== context.restaurant.id) {
    throw new DomainError('DIFFERENT_RESTAURANT', 'A cart holds one restaurant at a time.', {
      hint: 'Finish this order, or pass replace_cart: true to start again.',
      details: { dish_id: dish.id, restaurant_id: context.restaurant.id },
    });
  }
  if (!dish.isAvailable) {
    throw new DomainError('DISH_UNAVAILABLE', 'That dish is not available right now.', {
      hint: 'Choose a different dish.',
      details: { dish_id: dish.id },
    });
  }
  if (!eaters?.length) return assertDishSafe(context.profile, dish);
  for (const eater of eaters) assertDishSuitsEater(eater, dish);
}

/**
 * The cart after adding to a dish (`add`) or setting its quantity (`set`, where 0 removes it).
 * Taking things out is always allowed. `context.restaurant` is the dish's restaurant.
 */
export function changeCart(
  context: Context,
  cart: readonly CartLine[],
  change: { dish: Dish; qty: number; mode: 'add' | 'set'; replaceCart?: boolean },
): CartLine[] {
  const { dish, qty, mode, replaceCart = false } = change;
  const existing = cart.find((line) => line.dish.id === dish.id);
  const rest = cart.filter((line) => line.dish.id !== dish.id);
  if (mode === 'set' && qty === 0) return rest;

  // A quantity of 0 or less must never be a way to shrink a cart through "add".
  assertQuantities([{ dish, qty }]);
  const newQty = mode === 'add' ? (existing?.qty ?? 0) + qty : qty;
  if (existing && newQty < existing.qty) {
    return cart.map((line) => (line === existing ? { dish, qty: newQty } : line));
  }

  assertOrderable(context);
  const others = replaceCart
    ? rest.filter((line) => line.dish.restaurantId === dish.restaurantId)
    : rest;
  if (others.some((line) => line.dish.restaurantId !== dish.restaurantId)) {
    throw new DomainError(
      'DIFFERENT_RESTAURANT',
      'The cart already holds dishes from another restaurant.',
      {
        hint: 'Ask the user first, then pass replace_cart: true to start a new cart.',
        details: { dish_id: dish.id, cart_restaurant_id: others[0]!.dish.restaurantId },
      },
    );
  }
  assertDishOrderable(context, dish);

  const next = { dish, qty: newQty };
  const lines =
    existing && others.length === rest.length
      ? cart.map((line) => (line === existing ? next : line))
      : [...others, next];
  assertQuantities(lines);
  return lines;
}

export interface Quote {
  restaurant: Restaurant;
  lines: CartLine[];
  price: Price;
  etaMin: number;
  distanceKm: number;
  etaBreakdown: EtaBreakdown;
  safetyReceipt: SafetyCheck[];
  reconfirmReasons: ReconfirmReason[];
}

/** Checks the whole cart and prices it. Used by preview and again when the order is placed. */
export function evaluateCart(
  context: Context,
  lines: readonly CartLine[],
  constraints: OrderConstraints = {},
): Quote {
  const { profile, restaurant, now } = context;
  if (lines.length === 0) {
    throw new DomainError('CART_EMPTY', 'The cart is empty.', { hint: 'Add a dish first.' });
  }
  assertOrderable(context);
  assertQuantities(lines);
  for (const { dish, eaters } of lines) assertDishOrderable(context, dish, eaters);

  const eta = estimateEta({
    from: restaurant,
    to: profile,
    city: restaurant.city,
    prepMin: Math.max(...lines.map((line) => line.dish.prepTimeMin)),
    now,
  });
  const price = priceOrder(lines.map((line) => ({ qty: line.qty, unitPrice: line.dish.price })));

  const violations = constraintViolations(constraints, {
    lines,
    total: price.total,
    etaMin: eta.etaMin,
  });
  if (violations.length > 0) {
    throw new DomainError('CONSTRAINT_VIOLATION', violations.map((v) => v.message).join(' '), {
      hint: 'Change the cart, or ask the user which limit to relax.',
      details: { violations, total: price.total, eta_min: eta.etaMin },
    });
  }

  const reasons = reconfirmReasons(price.total, profile.budget);
  const set = Object.keys(constraints);
  const shared = lines.some((line) => line.eaters?.length);
  const receipt: SafetyCheck[] = [
    {
      check: 'diet',
      pass: true,
      detail: shared
        ? 'Every dish suits the diet of whoever chose it.'
        : `Every dish suits a ${profile.diet} diet.`,
    },
    {
      check: 'allergens',
      pass: true,
      detail: shared
        ? 'No dish contains anything that whoever chose it avoids.'
        : profile.allergens.length
          ? `No dish contains ${profile.allergens.join(', ')}.`
          : 'No allergies on the profile.',
    },
    {
      check: 'budget',
      pass: price.total <= profile.budget,
      detail: `Total ₹${price.total} against a budget of ₹${profile.budget}.`,
    },
    { check: 'eta', pass: true, detail: `Arrives in about ${eta.etaMin} min.` },
    { check: 'open', pass: true, detail: 'The restaurant is open.' },
    {
      check: 'constraints',
      pass: true,
      detail: set.length ? `Met: ${set.join(', ')}.` : 'None given for this order.',
    },
  ];

  return {
    restaurant,
    lines: [...lines],
    price,
    etaMin: eta.etaMin,
    distanceKm: eta.distanceKm,
    etaBreakdown: eta.breakdown,
    safetyReceipt: receipt,
    reconfirmReasons: reasons,
  };
}
