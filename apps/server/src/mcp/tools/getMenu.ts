import { menuViewSchema, text } from '@twiggy/shared';
import { z } from 'zod';
import { defineTool, READS } from '../tool.js';

export const getMenu = defineTool({
  name: 'get_menu',
  title: 'Get a restaurant menu',
  description:
    'The dishes of one restaurant that are safe for this user, with prices, spice level, allergens and dish ids. Set include_unsafe only if the user asks about a dish that is missing: unsafe dishes then appear with safe_for_you false and the reason, and cannot be ordered. delivers_to_you false means the restaurant is in another city. Next: add_to_cart.',
  input: z.strictObject({
    restaurant_id: text(100).min(1).describe('From search_restaurants, e.g. "R001".'),
    include_unsafe: z.boolean().default(false),
  }),
  output: menuViewSchema,
  annotations: READS,
  run: ({ ctx, services }, { restaurant_id, include_unsafe }) =>
    services.catalog.menu(ctx, restaurant_id, include_unsafe),
});
