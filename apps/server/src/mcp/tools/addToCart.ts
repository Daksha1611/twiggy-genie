import { cartResultSchema, MAX_QTY_PER_DISH, text } from '@twiggy/shared';
import { z } from 'zod';
import { defineTool, EDITS } from '../tool.js';

export const addToCart = defineTool({
  name: 'add_to_cart',
  title: 'Add to cart',
  description: `Puts more of a dish in the cart; calling it again adds again (use update_cart_item to set a quantity). Refused if the dish breaks the user's diet or allergies, the restaurant is closed or in another city, or the cart holds another restaurant's food (DIFFERENT_RESTAURANT: ask the user before passing replace_cart). Follow the error's hint; do not retry a refused dish. Up to ${MAX_QTY_PER_DISH} of one dish. Next: preview_order.`,
  input: z.strictObject({
    dish_id: text(100).min(1).describe('From search_restaurants or get_menu, e.g. "D0001".'),
    quantity: z.number().int().min(-1000).max(1000).default(1).describe('1 to 20.'),
    replace_cart: z
      .boolean()
      .default(false)
      .describe('Empties the cart first. Only after the user agrees.'),
  }),
  output: cartResultSchema,
  annotations: EDITS,
  async run({ ctx, services }, { dish_id, quantity, replace_cart }) {
    return {
      cart: await services.carts.change(ctx, {
        dishId: dish_id,
        qty: quantity,
        mode: 'add',
        replaceCart: replace_cart,
      }),
    };
  },
});
