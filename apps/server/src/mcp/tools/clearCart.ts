import { cartResultSchema } from '@twiggy/shared';
import { z } from 'zod';
import { defineTool, EDITS } from '../tool.js';

export const clearCart = defineTool({
  name: 'clear_cart',
  title: 'Empty the cart',
  description: 'Removes everything from the cart. Use when the user wants to start again.',
  input: z.strictObject({}),
  output: cartResultSchema,
  annotations: EDITS,
  async run({ ctx, services }) {
    return { cart: await services.carts.remove(ctx) };
  },
});
