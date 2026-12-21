import { cartViewSchema } from '@twiggy/shared';
import { z } from 'zod';
import { defineTool, READS } from '../tool.js';

export const viewCart = defineTool({
  name: 'view_cart',
  title: 'View cart',
  description:
    'What is in the cart now, with prices, total and delivery time. Read "warnings": they list anything that would stop the order or need a second confirmation. Use it before changing the cart. It does not give a confirmation_id; preview_order does.',
  input: z.strictObject({}),
  output: cartViewSchema,
  annotations: READS,
  run: ({ ctx, services }) => services.carts.view(ctx),
});
