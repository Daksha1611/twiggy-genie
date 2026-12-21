/**
 * The only code that knows the dataset's file layout and field names. Everything after it works
 * with the internal shapes below.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIET_CLASSES, type DietClass } from '@twiggy/shared';
import { z } from 'zod';

export interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  area: string;
  cuisines: string[];
  description: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isActive: boolean;
}

export interface RawDish {
  id: string;
  restaurantId: string;
  name: string;
  description: string;
  cuisine: string;
  dietClass: DietClass;
  jainFriendly: boolean;
  spiceLevel: number;
  /** Null when the dataset says nothing about allergens, which is not the same as none. */
  allergens: string[] | null;
  price: number;
  prepMinutes: number;
  rating: number;
  isAvailable: boolean;
}

export interface Dataset {
  restaurants: RawRestaurant[];
  dishes: RawDish[];
}

export const DEFAULT_DATA_DIR = fileURLToPath(
  new URL('../../../../data/twiggy_genie_v1/', import.meta.url),
);

const text = z.string().trim().min(1);

const restaurantSchema = z.object({
  id: text,
  name: text,
  city: text,
  cuisine: text,
  description: z.string().default(''),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating: z.number().min(0).max(5),
  open_hours: z.string(),
  is_open: z.boolean(),
});

const dishSchema = z.object({
  id: text,
  restaurant_id: text,
  name: text,
  veg_type: z.enum(DIET_CLASSES),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()).nullish(),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().nonnegative(),
  rating: z.number().min(0).max(5),
});

export function adapt(restaurantRows: unknown, dishRows: unknown): Dataset {
  const restaurants = z
    .array(restaurantSchema)
    .parse(restaurantRows)
    .map((r): RawRestaurant => ({
      id: r.id,
      name: r.name,
      city: r.city,
      area: r.city,
      cuisines: [r.cuisine],
      description: r.description,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.open_hours,
      isActive: r.is_open,
    }));
  const byId = new Map(restaurants.map((r) => [r.id, r]));
  if (byId.size !== restaurants.length) throw new Error('Dataset has repeated restaurant ids');

  const dishes = z
    .array(dishSchema)
    .parse(dishRows)
    .map((d): RawDish => {
      const restaurant = byId.get(d.restaurant_id);
      if (!restaurant) throw new Error(`Dish ${d.id} points to unknown ${d.restaurant_id}`);
      return {
        id: d.id,
        restaurantId: d.restaurant_id,
        name: d.name,
        description: '',
        cuisine: restaurant.cuisines[0] ?? '',
        dietClass: d.veg_type,
        jainFriendly: d.jain_friendly,
        spiceLevel: d.spice_level,
        allergens: d.allergens ?? null,
        price: d.price,
        prepMinutes: d.prep_minutes,
        rating: d.rating,
        isAvailable: true,
      };
    });
  if (new Set(dishes.map((d) => d.id)).size !== dishes.length) {
    throw new Error('Dataset has repeated dish ids');
  }

  return { restaurants, dishes };
}

export async function loadDataset(dir: string = DEFAULT_DATA_DIR): Promise<Dataset> {
  const read = async (file: string): Promise<unknown> =>
    JSON.parse(await readFile(path.join(dir, file), 'utf8'));
  return adapt(await read('restaurants.json'), await read('dishes.json'));
}
