import type { Dish, Profile, Restaurant } from '../../src/domain/types.js';

/** The fixed clock for tests: 21 December 2026 at the given IST time. */
export const at = (time: string): Date => new Date(`2026-12-21T${time}:00+05:30`);

export const PUNE = { lat: 18.5116, lng: 73.8745 };

export const restaurant = (over: Partial<Restaurant> = {}): Restaurant => ({
  id: 'R900',
  name: 'Test Kitchen',
  city: 'Pune',
  cuisines: ['Biryani'],
  ...PUNE,
  rating: 4.2,
  opensMin: 600,
  closesMin: 1380,
  isActive: true,
  injectionFlagged: false,
  ...over,
});

export const dish = (over: Partial<Dish> = {}): Dish => ({
  id: 'D9000',
  restaurantId: 'R900',
  nameSafe: 'Veg Biryani',
  dietClass: 'veg',
  jainFriendly: true,
  spiceLevel: 2,
  allergens: [],
  allergensUnknown: false,
  price: 200,
  prepTimeMin: 20,
  rating: 4,
  isAvailable: true,
  ...over,
});

export const profile = (over: Partial<Profile> = {}): Profile => ({
  diet: 'nonveg',
  allergens: [],
  budget: 500,
  city: 'Pune',
  ...PUNE,
  ...over,
});
