import { cartResultSchema, text } from '@twiggy/shared';
import { z } from 'zod';
import { defineTool, EDITS } from '../tool.js';

export const updateCartItem = defineTool({
  name: 'update_cart_item',
  title: 'Change a quantity',
  description:
    'Sets how many of a dish already in the cart there should be ("make it two"); 0 removes it. Call view_cart first if unsure which dish is meant. Next: preview_order, since any earlier preview no longer matches.',
  input: z.strictObject({
    dish_id: text(100).min(1),
    quantity: z.number().int().min(0).max(1000).describe('The new total, 0 to 20.'),
  }),
  output: cartResultSchema,
  annotations: EDITS,
  async run({ ctx, services }, { dish_id, quantity }) {
    return {
      cart: await services.carts.change(ctx, { dishId: dish_id, qty: quantity, mode: 'set' }),
    };
  },
});
