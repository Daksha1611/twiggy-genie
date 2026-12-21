import {
  DEFAULT_SEARCH_LIMIT,
  MAX_SEARCH_LIMIT,
  SEARCH_SORTS,
  searchResultSchema,
  text,
} from '@twiggy/shared';
import { z } from 'zod';
import { defineTool, READS } from '../tool.js';

const spice = z.number().int().min(0).max(5);

export const searchRestaurants = defineTool({
  name: 'search_restaurants',
  title: 'Search restaurants and dishes',
  description: `Start here. Finds dishes in the user's city that are safe for their diet and allergies, grouped by restaurant, with prices, delivery time and whether the place is open.

Pass the user's own words in "query" (a dish, cuisine or craving; limits such as "under 300", "in 30 minutes", "no peanuts" or "no butter chicken" are understood, and Hindi food words). Use the other fields only for limits the user stated.

Read "match": "exact" means "restaurants" holds what was asked for. "none" means nothing matches: "unavailable" says why, and "alternatives" holds different food, possibly breaking the limits listed in unavailable.relaxed. Tell the user it is not available and get a yes before adding an alternative.

Next: add_to_cart with a dish id, or get_menu to see more from one restaurant.`,
  input: z.strictObject({
    query: text(300).optional().describe('The request in plain words, e.g. "spicy veg under 300".'),
    cuisine: text(40).optional().describe('e.g. "Chinese", "South Indian", "Desserts".'),
    veg_only: z.boolean().optional(),
    max_price: z.number().positive().optional().describe('Most to pay per dish, in rupees.'),
    min_rating: z.number().min(0).max(5).optional(),
    max_eta_min: z.number().positive().optional().describe('Longest delivery time, in minutes.'),
    min_spice: spice.optional().describe('0 (none) to 5 (very hot).'),
    max_spice: spice.optional(),
    exclude_allergens: z
      .array(z.string().max(40))
      .max(30)
      .optional()
      .describe("Only extra ones. The profile's allergies always apply."),
    open_now: z.boolean().default(true),
    sort: z.enum(SEARCH_SORTS).default('relevance'),
    limit: z.number().int().min(1).max(MAX_SEARCH_LIMIT).default(DEFAULT_SEARCH_LIMIT),
  }),
  output: searchResultSchema,
  annotations: READS,
  run: ({ ctx, services }, args) => services.catalog.search(ctx, args),
});
