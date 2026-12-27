/**
 * Restaurants and dishes, held in memory for search and menus: they do not change while the server
 * runs. Carts and orders read the database again, so a change there still reaches every order.
 * No description column is ever selected.
 */
import type { MenuView, SearchResult } from '@twiggy/shared';
import { inArray } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { dishes, restaurants } from '../db/schema.js';
import type { Clock } from './clock.js';
import { DomainError } from './errors.js';
import { unsafeReasons } from './policy/dish.js';
import { requireProfile } from './profile.service.js';
import { buildIndex, search, type SearchIndex, type SearchOptions } from './search/search.js';
import type { CatalogEntry, Dish, Restaurant } from './types.js';
import type { Ctx, Queries } from './userData.js';
import { dishView, restaurantView } from './views.js';

const restaurantColumns = {
  id: restaurants.id,
  name: restaurants.name,
  city: restaurants.city,
  cuisines: restaurants.cuisines,
  lat: restaurants.lat,
  lng: restaurants.lng,
  rating: restaurants.rating,
  opensMin: restaurants.opensMin,
  closesMin: restaurants.closesMin,
  isActive: restaurants.isActive,
  injectionFlagged: restaurants.injectionFlagged,
};

const dishColumns = {
  id: dishes.id,
  restaurantId: dishes.restaurantId,
  nameSafe: dishes.nameSafe,
  dietClass: dishes.dietClass,
  jainFriendly: dishes.jainFriendly,
  spiceLevel: dishes.spiceLevel,
  allergens: dishes.allergens,
  allergensUnknown: dishes.allergensUnknown,
  price: dishes.price,
  prepTimeMin: dishes.prepTimeMin,
  rating: dishes.rating,
  isAvailable: dishes.isAvailable,
};

export async function findDishes(db: Queries, ids: readonly string[]): Promise<Map<string, Dish>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select(dishColumns)
    .from(dishes)
    .where(inArray(dishes.id, [...ids]));
  return new Map(rows.map((row) => [row.id, row]));
}

export async function findRestaurant(db: Queries, id: string): Promise<Restaurant> {
  const [row] = await db
    .select(restaurantColumns)
    .from(restaurants)
    .where(inArray(restaurants.id, [id]));
  if (!row) throw new DomainError('RESTAURANT_NOT_FOUND', 'There is no such restaurant.');
  return row;
}

interface Loaded {
  entries: CatalogEntry[];
  byId: Map<string, CatalogEntry>;
  index: SearchIndex;
}

export function createCatalog({ db, clock }: { db: Db; clock: Clock }) {
  let loading: Promise<Loaded> | undefined;

  async function read(): Promise<Loaded> {
    const [places, menu] = await Promise.all([
      db.select(restaurantColumns).from(restaurants).orderBy(restaurants.id),
      db.select(dishColumns).from(dishes).orderBy(dishes.id),
    ]);
    const entries = places.map((restaurant) => ({ restaurant, dishes: [] as Dish[] }));
    const byId = new Map(entries.map((entry) => [entry.restaurant.id, entry]));
    for (const dish of menu) byId.get(dish.restaurantId)?.dishes.push(dish);
    return { entries, byId, index: buildIndex(entries) };
  }

  /** Read once. A failed or empty read is tried again next time. */
  function load(): Promise<Loaded> {
    loading ??= read().then(
      (result) => {
        if (result.entries.length === 0) loading = undefined;
        else loaded = true;
        return result;
      },
      (error: unknown) => {
        loading = undefined;
        throw error;
      },
    );
    return loading;
  }

  let loaded = false;

  return {
    load,
    /** Whether search is ready to answer without reading the database first. */
    isLoaded: () => loaded,

    async search(ctx: Ctx, options: SearchOptions = {}): Promise<SearchResult> {
      const profile = await requireProfile(db, ctx);
      const { index } = await load();
      return search({ index, profile, now: clock(), options });
    },

    /**
     * A menu may be read from anywhere; ordering is what the city limits. Unsafe dishes appear
     * only on request, marked with the reason.
     */
    async menu(ctx: Ctx, restaurantId: string, includeUnsafe = false): Promise<MenuView> {
      const profile = await requireProfile(db, ctx);
      const entry = (await load()).byId.get(restaurantId);
      if (!entry) throw new DomainError('RESTAURANT_NOT_FOUND', 'There is no such restaurant.');
      return {
        restaurant: restaurantView(entry.restaurant, clock()),
        delivers_to_you: entry.restaurant.city === profile.city,
        dishes: entry.dishes
          .filter((dish) => includeUnsafe || unsafeReasons(profile, dish).length === 0)
          .map((dish) => dishView(dish, profile)),
      };
    },
  };
}

export type Catalog = ReturnType<typeof createCatalog>;
