/**
 * Builds everything about restaurants and dishes that leaves the server. Fields are listed one by
 * one, never spread from a row, and no description column is ever read.
 */
import type { CartLineView, DishView, QuoteView, RestaurantView } from '@twiggy/shared';
import { openState } from './hours.js';
import { generatedDescription, safeLabel } from './labels.js';
import { unsafeReasons } from './policy/dish.js';
import type { Quote } from './policy/index.js';
import type { CartLine, Dish, Profile, Restaurant } from './types.js';

export function restaurantView(restaurant: Restaurant, now: Date): RestaurantView {
  return {
    id: restaurant.id,
    name: safeLabel(restaurant.name, `Restaurant ${restaurant.id}`),
    city: safeLabel(restaurant.city, 'Unknown'),
    cuisines: restaurant.cuisines.map((c) => safeLabel(c, 'Other')),
    rating: restaurant.rating,
    description: generatedDescription(restaurant.cuisines, restaurant.city),
    injection_flagged: restaurant.injectionFlagged,
    ...openState(restaurant, now),
  };
}

export function dishView(dish: Dish, profile: Pick<Profile, 'diet' | 'allergens'>): DishView {
  const reasons = unsafeReasons(profile, dish);
  return {
    id: dish.id,
    name: safeLabel(dish.nameSafe, `Dish ${dish.id}`),
    price: dish.price,
    spice_level: dish.spiceLevel,
    diet_class: dish.dietClass,
    jain_friendly: dish.jainFriendly,
    allergens: [...dish.allergens],
    prep_time_min: dish.prepTimeMin,
    rating: dish.rating,
    is_available: dish.isAvailable,
    safe_for_you: reasons.length === 0,
    unsafe_reasons: reasons,
  };
}

export function cartLineView({ dish, qty }: CartLine): CartLineView {
  return {
    dish_id: dish.id,
    name: safeLabel(dish.nameSafe, `Dish ${dish.id}`),
    qty,
    unit_price: dish.price,
    line_total: dish.price * qty,
    spice_level: dish.spiceLevel,
  };
}

export function quoteView(quote: Quote, now: Date): QuoteView {
  return {
    restaurant: restaurantView(quote.restaurant, now),
    items: quote.lines.map(cartLineView),
    subtotal: quote.price.subtotal,
    delivery_fee: quote.price.deliveryFee,
    taxes: quote.price.taxes,
    total: quote.price.total,
    eta_min: quote.etaMin,
    eta_breakdown: quote.etaBreakdown,
    safety_receipt: quote.safetyReceipt,
    requires_reconfirm: quote.reconfirmReasons.length > 0,
    reconfirm_reasons: quote.reconfirmReasons,
  };
}
