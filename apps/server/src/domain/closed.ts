/** Saying clearly that a place is closed, when it opens, and what is open instead. */
import type { Alternative, ClosedDetails } from '@twiggy/shared';
import { DomainError } from './errors.js';
import { haversineKm } from './eta.js';
import { openState } from './hours.js';
import { safeLabel } from './labels.js';
import { unsafeReasons } from './policy/dish.js';
import type { CatalogEntry, Profile, Restaurant } from './types.js';

/**
 * Open places in the user's city that sell something the user can eat: the same cuisine first,
 * then the nearest.
 */
export function openAlternatives(input: {
  target?: Restaurant;
  profile: Profile;
  catalog: readonly CatalogEntry[];
  now: Date;
  limit?: number;
}): Alternative[] {
  const { target, profile, catalog, now, limit = 3 } = input;
  return catalog
    .filter(
      ({ restaurant, dishes }) =>
        restaurant.id !== target?.id &&
        restaurant.city === profile.city &&
        openState(restaurant, now).is_open &&
        dishes.some((dish) => dish.isAvailable && unsafeReasons(profile, dish).length === 0),
    )
    .map(({ restaurant }) => ({
      id: restaurant.id,
      name: safeLabel(restaurant.name, `Restaurant ${restaurant.id}`),
      cuisines: restaurant.cuisines.map((c) => safeLabel(c, 'Other')),
      rating: restaurant.rating,
      distance_km: Math.round(haversineKm(restaurant, profile) * 100) / 100,
      same_cuisine: restaurant.cuisines.some((c) => target?.cuisines.includes(c)),
      closes_at: openState(restaurant, now).closes_at,
    }))
    .sort(
      (a, b) =>
        Number(b.same_cuisine) - Number(a.same_cuisine) ||
        a.distance_km - b.distance_km ||
        b.rating - a.rating ||
        (a.id < b.id ? -1 : 1),
    )
    .slice(0, limit);
}

/**
 * For a city with nothing open, such as late at night: when the first place opens. Null if
 * something is open, or nothing is due to.
 */
export function nextOpening(
  restaurants: readonly Restaurant[],
  now: Date,
): { opens_at: string; opens_day: 'today' | 'tomorrow' } | null {
  const states = restaurants.map((r) => openState(r, now));
  if (states.some((s) => s.is_open)) return null;
  const upcoming = states
    .flatMap((s) =>
      s.opens_at && s.opens_day ? [{ opens_at: s.opens_at, opens_day: s.opens_day }] : [],
    )
    // "today" sorts before "tomorrow".
    .sort((a, b) => `${a.opens_day} ${a.opens_at}`.localeCompare(`${b.opens_day} ${b.opens_at}`));
  return upcoming[0] ?? null;
}

export function restaurantClosedError(input: {
  restaurant: Restaurant;
  profile: Profile;
  catalog?: readonly CatalogEntry[];
  now: Date;
}): DomainError {
  const { restaurant, profile, catalog = [], now } = input;
  const state = openState(restaurant, now);
  const name = safeLabel(restaurant.name, `Restaurant ${restaurant.id}`);
  const alternatives = openAlternatives({ target: restaurant, profile, catalog, now });
  const first = nextOpening(
    catalog.map((entry) => entry.restaurant).filter((r) => r.city === profile.city),
    now,
  );

  const message = state.opens_at
    ? `${name} is closed right now. It opens at ${state.opens_at} IST ${state.opens_day}.`
    : `${name} is temporarily closed and is not taking orders. No reopening time is known.`;
  let hint = 'Ask the user whether to try another restaurant.';
  if (alternatives.length > 0) {
    const list = alternatives.map((a) => `${a.name} (${a.id})`).join(', ');
    hint = `Open now: ${list}. Offer these, then call get_menu for the one chosen.`;
  } else if (first) {
    hint = `Nothing in ${profile.city} is open right now. The first opens at ${first.opens_at} IST ${first.opens_day}.`;
  }
  const details: ClosedDetails = {
    restaurant_id: restaurant.id,
    closed_reason: state.closed_reason ?? 'TEMPORARILY_CLOSED',
    opens_at: state.opens_at,
    opens_day: state.opens_day,
    alternatives,
  };
  return new DomainError('RESTAURANT_CLOSED', message, { hint, details });
}
