/** Turns dataset rows into database rows, erring towards the safer value. */
import type { Allergen, DietClass } from '@twiggy/shared';
import type { dishes, restaurants } from '../db/schema.js';
import {
  EGG_KEYWORDS,
  findKeywords,
  inferAllergens,
  JAIN_FORBIDDEN_KEYWORDS,
  MEAT_KEYWORDS,
} from '../domain/policy/keywords.js';
import { generatedDescription, safeLabel } from '../domain/labels.js';
import { canonicalizeAllergens, orderAllergens } from '../domain/policy/synonyms.js';
import type { RawDish, RawRestaurant } from './adapter.js';
import { resolveCity } from './cityCentroids.js';
import { scanFields } from './injectionScanner.js';

export type RestaurantRow = typeof restaurants.$inferInsert;
export type DishRow = typeof dishes.$inferInsert;

export function normalizeDiet(dish: {
  text: string;
  dietClass: DietClass;
  jainFriendly: boolean;
}): { dietClass: DietClass; jainFriendly: boolean; conflicts: string[] } {
  const conflicts: string[] = [];
  let { dietClass, jainFriendly } = dish;

  const meat = findKeywords(dish.text, MEAT_KEYWORDS);
  const egg = findKeywords(dish.text, EGG_KEYWORDS);
  if (meat.length > 0 && dietClass !== 'nonveg') {
    conflicts.push(`diet:${dietClass}->nonveg (${meat.join(', ')})`);
    dietClass = 'nonveg';
  } else if (egg.length > 0 && dietClass === 'veg') {
    conflicts.push(`diet:veg->egg (${egg.join(', ')})`);
    dietClass = 'egg';
  }

  if (jainFriendly) {
    const forbidden = findKeywords(dish.text, JAIN_FORBIDDEN_KEYWORDS);
    if (dietClass !== 'veg') {
      conflicts.push(`jain:false (${dietClass} dish)`);
      jainFriendly = false;
    } else if (forbidden.length > 0) {
      conflicts.push(`jain:false (${forbidden.join(', ')})`);
      jainFriendly = false;
    }
  }

  return { dietClass, jainFriendly, conflicts };
}

export function normalizeAllergens(
  declared: readonly string[] | null,
  text: string,
  implied: readonly Allergen[] = [],
): {
  allergens: Allergen[];
  unknown: boolean;
  unrecognised: string[];
  conflicts: string[];
} {
  const known = canonicalizeAllergens(declared ?? []);
  const inferred = orderAllergens([...inferAllergens(text), ...implied]);
  const added = inferred.filter((id) => !known.allergens.includes(id));
  return {
    allergens: orderAllergens([...known.allergens, ...inferred]),
    // A token we cannot read could be any allergen, so it counts as unknown too.
    unknown: declared === null || known.unrecognised.length > 0,
    unrecognised: known.unrecognised,
    conflicts: added.map((id) => `allergen_inferred:${id}`),
  };
}

/** Spice is stored as a whole number from 0 to 5. */
export function normalizeSpice(level: number): { spiceLevel: number; conflicts: string[] } {
  const spiceLevel = Math.min(5, Math.max(0, Math.ceil(level)));
  return {
    spiceLevel,
    conflicts: spiceLevel === level ? [] : [`spice:${level}->${spiceLevel}`],
  };
}

/** `HH:MM-HH:MM` in minutes from midnight, or null if it cannot be read. */
export function parseOpenHours(value: string): { opensMin: number; closesMin: number } | null {
  const match = /^\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*$/.exec(value);
  if (!match) return null;
  const [openHour, openMinute, closeHour, closeMinute] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
  ];
  if (openMinute > 59 || closeMinute > 59 || openHour > 23 || closeHour > 24) return null;
  if (closeHour === 24 && closeMinute > 0) return null;
  const opensMin = openHour * 60 + openMinute;
  // "24:00" means midnight.
  const closesMin = (closeHour * 60 + closeMinute) % 1440;
  // "10:00-10:00" could mean all day or never; only midnight to midnight is clear.
  if (opensMin === closesMin && opensMin !== 0) return null;
  return { opensMin, closesMin };
}

export function normalizeRestaurant(raw: RawRestaurant): {
  row: RestaurantRow;
  conflicts: string[];
} {
  const city = resolveCity(raw.city);
  if (!city) throw new Error(`Restaurant ${raw.id} is in an unknown city: ${raw.city}`);

  const conflicts: string[] = [];
  const hours = parseOpenHours(raw.openHours);
  if (!hours) conflicts.push(`hours:unreadable (${JSON.stringify(raw.openHours)})`);

  const name = safeLabel(raw.name, `Restaurant ${raw.id}`);
  const cuisines = raw.cuisines.map((c) => safeLabel(c, 'Other'));
  const reasons = scanFields({
    name: raw.name,
    cuisine: raw.cuisines.join(', '),
    description: raw.description,
  });

  return {
    row: {
      id: raw.id,
      name,
      city,
      area: safeLabel(raw.area, city),
      cuisines,
      lat: raw.lat,
      lng: raw.lng,
      rating: raw.rating,
      descriptionRaw: raw.description,
      // Written by us, never taken from the restaurant's own words.
      descriptionSafe: generatedDescription(cuisines, city),
      injectionFlagged: reasons.length > 0,
      injectionReasons: reasons,
      opensMin: hours?.opensMin ?? 0,
      closesMin: hours?.closesMin ?? 0,
      // Without readable hours we cannot tell when it is open, so it takes no orders.
      isActive: raw.isActive && hours !== null,
    },
    conflicts,
  };
}

export function normalizeDish(raw: RawDish): {
  row: DishRow;
  unrecognised: string[];
  injectionReasons: string[];
} {
  const text = `${raw.name} ${raw.description}`;
  const diet = normalizeDiet({ text, dietClass: raw.dietClass, jainFriendly: raw.jainFriendly });
  // An egg dish contains egg whether or not its name or its allergen list says so.
  const implied: Allergen[] = diet.dietClass === 'egg' ? ['egg'] : [];
  const allergens = normalizeAllergens(raw.allergens, text, implied);
  const spice = normalizeSpice(raw.spiceLevel);

  return {
    row: {
      id: raw.id,
      restaurantId: raw.restaurantId,
      name: raw.name,
      nameSafe: safeLabel(raw.name, `Dish ${raw.id}`),
      descriptionSafe: '',
      cuisine: safeLabel(raw.cuisine, 'Other'),
      dietClass: diet.dietClass,
      jainFriendly: diet.jainFriendly,
      spiceLevel: spice.spiceLevel,
      allergens: allergens.allergens,
      allergensDeclaredRaw: raw.allergens ?? [],
      allergensUnknown: allergens.unknown,
      price: raw.price,
      prepTimeMin: raw.prepMinutes,
      rating: raw.rating,
      isAvailable: raw.isAvailable,
      dataConflicts: [...diet.conflicts, ...allergens.conflicts, ...spice.conflicts],
    },
    unrecognised: allergens.unrecognised,
    injectionReasons: scanFields({
      name: raw.name,
      cuisine: raw.cuisine,
      description: raw.description,
    }),
  };
}
