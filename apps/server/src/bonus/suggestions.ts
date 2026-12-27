/**
 * Three things to tap at the start of a chat, by the time in India and the weather. Only dishes
 * that are safe for this user, within their budget and from a place open now are offered.
 */
import type { City, SuggestionsView } from '@twiggy/shared';
import type { Catalog } from '../domain/catalog.service.js';
import type { Ctx } from '../domain/userData.js';
import type { Sky } from './weather.js';

export type Meal = 'breakfast' | 'lunch' | 'snacks' | 'dinner' | 'late night';

export function mealAt(at: Date): Meal {
  const hour = Math.floor(((at.getUTCHours() * 60 + at.getUTCMinutes() + 330) % 1440) / 60);
  if (hour >= 5 && hour < 11) return 'breakfast';
  if (hour >= 11 && hour < 16) return 'lunch';
  if (hour >= 16 && hour < 19) return 'snacks';
  if (hour >= 19 && hour < 23) return 'dinner';
  return 'late night';
}

/** Dishes of the dataset, best first. Several of each, since some will not be safe or open. */
const BY_MEAL: Record<Meal, string[]> = {
  breakfast: ['Masala Dosa', 'Idli Sambar', 'Rava Upma', 'Aloo Paratha', 'Medu Vada'],
  lunch: ['Veg Thali', 'Biryani', 'Dal Makhani', 'Chole Bhature', 'Grilled Chicken Bowl'],
  snacks: ['Vada Pav', 'Pav Bhaji', 'Bhel Puri', 'Dabeli', 'Pani Puri'],
  dinner: ['Paneer Butter Masala', 'Butter Chicken', 'Biryani', 'Dal Makhani', 'Fried Rice'],
  'late night': ['Noodles', 'Fried Rice', 'Chocolate Brownie', 'Gulab Jamun', 'Kathi Roll'],
};

/** The dataset sells no chai or pakora; these are its nearest to each kind of day. */
const BY_SKY: Record<Exclude<Sky, 'fair'>, string[]> = {
  rain: ['Medu Vada', 'Vada Pav', 'Pav Bhaji'],
  hot: ['Fruit Custard', 'Rasmalai', 'Sprouts Chaat', 'Quinoa Salad'],
  cold: ['Gulab Jamun', 'Khichdi', 'Rogan Josh', 'Dal Makhani'],
};

const SKY_WORDS: Record<Sky, string> = {
  rain: 'Raining',
  hot: 'A hot day',
  cold: 'A cool day',
  fair: '',
};

export async function suggestions(input: {
  catalog: Catalog;
  ctx: Ctx;
  city: City;
  budget: number;
  now: Date;
  sky: Sky | null;
}): Promise<SuggestionsView> {
  const { catalog, ctx, city, budget, now, sky } = input;
  const meal = mealAt(now);
  const offered = async (names: string[], most: number, not: string[] = []) => {
    const found: string[] = [];
    for (const name of names) {
      if (found.length === most) break;
      if (not.includes(name)) continue;
      const result = await catalog.search(ctx, { query: name, max_price: budget, limit: 1 });
      if (result.match === 'exact') found.push(name);
    }
    return found;
  };
  const forSky = sky && sky !== 'fair' ? await offered(BY_SKY[sky], 2) : [];
  const forMeal = await offered(BY_MEAL[meal], 3 - forSky.length, forSky);
  const why = forSky.length > 0 && sky ? `${SKY_WORDS[sky]} in ${city}. ` : '';
  return {
    headline: `${why}Ideas for ${meal}:`,
    suggestions: [...forSky, ...forMeal].map((name) => ({
      label: name,
      message: `I'd like ${name.toLowerCase()}`,
    })),
  };
}
