/** What the rules need to know. Database rows fit these, extra columns and all. */
import type { Allergen, Diet, DietClass } from '@twiggy/shared';

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisines: readonly string[];
  lat: number;
  lng: number;
  rating: number;
  opensMin: number;
  closesMin: number;
  isActive: boolean;
  injectionFlagged: boolean;
}

export interface Dish {
  id: string;
  restaurantId: string;
  nameSafe: string;
  dietClass: DietClass;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: readonly Allergen[];
  allergensUnknown: boolean;
  price: number;
  prepTimeMin: number;
  rating: number;
  isAvailable: boolean;
}

export interface Profile {
  diet: Diet;
  allergens: readonly Allergen[];
  budget: number;
  city: string;
  lat: number;
  lng: number;
}

export interface CartLine {
  dish: Dish;
  qty: number;
  /**
   * In a group order, the people who chose this dish: it is checked against each of them. Without
   * it, against the user who is ordering.
   */
  eaters?: readonly Pick<Profile, 'diet' | 'allergens'>[];
}

export interface CatalogEntry {
  restaurant: Restaurant;
  dishes: readonly Dish[];
}
