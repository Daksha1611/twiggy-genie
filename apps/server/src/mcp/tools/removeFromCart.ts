import { cartResultSchema, text } from '@twiggy/shared';
import { z } from 'zod';
import { defineTool, EDITS } from '../tool.js';

export const removeFromCart = defineTool({
  name: 'remove_from_cart',
  title: 'Remove from cart',
  description: 'Takes one dish out of the cart, whatever its quantity.',
  input: z.strictObject({ dish_id: text(100).min(1) }),
  output: cartResultSchema,
  annotations: EDITS,
  async run({ ctx, services }, { dish_id }) {
    return { cart: await services.carts.remove(ctx, dish_id) };
  },
});
