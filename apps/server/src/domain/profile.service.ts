/** A user's diet, allergies, budget and address. Every rule reads these. */
import { CITIES, type Allergen, type Diet, type ProfileInput } from '@twiggy/shared';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { profiles } from '../db/schema.js';
import { CITY_CENTROIDS, resolveCity } from '../seed/cityCentroids.js';
import { DomainError } from './errors.js';
import { haversineKm } from './eta.js';
import { canonicalizeAllergens } from './policy/synonyms.js';
import type { Ctx } from './userData.js';

/** An address further than this from the city centre is not in that city. */
export const MAX_KM_FROM_CENTRE = 50;

export interface ProfileValues {
  diet: Diet;
  allergens: Allergen[];
  budget: number;
  city: string;
  addressLine: string;
  lat: number;
  lng: number;
}

/** What the user typed, in the form the rules use. Refuses anything it cannot be sure of. */
export function profileValues(
  input: Pick<ProfileInput, 'diet' | 'allergens' | 'city' | 'budget'> &
    Partial<Pick<ProfileInput, 'address_line' | 'lat' | 'lng'>>,
): ProfileValues {
  const city = resolveCity(input.city);
  if (!city) {
    throw new DomainError('UNKNOWN_CITY', 'We do not deliver to that city.', {
      hint: `Choose one of: ${CITIES.join(', ')}.`,
      details: { cities: [...CITIES] },
    });
  }
  // Dropping a name we cannot read would leave an allergy unprotected.
  const { allergens, unrecognised } = canonicalizeAllergens(input.allergens);
  if (unrecognised.length > 0) {
    throw new DomainError('UNKNOWN_ALLERGEN', 'Some allergens were not recognised.', {
      hint: 'Use names such as peanut, tree_nut, dairy, gluten, soy, egg, shellfish, fish, sesame, mustard.',
      details: { unrecognised },
    });
  }
  const centre = CITY_CENTROIDS[city];
  const at =
    input.lat === undefined || input.lng === undefined
      ? centre
      : { lat: input.lat, lng: input.lng };
  if (haversineKm(at, centre) > MAX_KM_FROM_CENTRE) {
    throw new DomainError('LOCATION_OUTSIDE_CITY', `That location is not in ${city}.`, {
      hint: 'Check the city, or leave out lat and lng to use the city centre.',
    });
  }
  return {
    diet: input.diet,
    allergens,
    budget: input.budget,
    city,
    addressLine: input.address_line ?? '',
    lat: at.lat,
    lng: at.lng,
  };
}

export async function getProfile(db: Db, { userId }: Ctx): Promise<ProfileValues | null> {
  const [row] = await db.select().from(profiles).where(eq(profiles.userId, userId));
  if (!row) return null;
  const { diet, allergens, budget, city, addressLine, lat, lng } = row;
  return { diet, allergens, budget, city, addressLine, lat, lng };
}

export async function saveProfile(db: Db, { userId }: Ctx, values: ProfileValues): Promise<void> {
  await db
    .insert(profiles)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: profiles.userId, set: { ...values, updatedAt: sql`now()` } });
}

/** Every rule reads the profile, so nothing is searched, added or ordered without one. */
export async function requireProfile(db: Db, ctx: Ctx): Promise<ProfileValues> {
  const profile = await getProfile(db, ctx);
  if (!profile) {
    throw new DomainError('PROFILE_REQUIRED', 'Save your profile first.', {
      hint: 'Set the diet, allergies, city and budget, then try again.',
    });
  }
  return profile;
}

/** The shape REST and MCP return. */
export function profileView({ addressLine, ...rest }: ProfileValues) {
  return { ...rest, address_line: addressLine };
}
