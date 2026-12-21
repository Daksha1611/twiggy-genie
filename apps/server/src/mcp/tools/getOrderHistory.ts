import { orderHistorySchema } from '@twiggy/shared';
import { z } from 'zod';
import { MAX_HISTORY } from '../../domain/order.service.js';
import { defineTool, READS } from '../tool.js';

export const getOrderHistory = defineTool({
  name: 'get_order_history',
  title: 'Order history',
  description:
    'The user\'s past orders, newest first. Use for "my usual" or "the same as last time". Ordering one again still needs add_to_cart, preview_order and a yes.',
  input: z.strictObject({ limit: z.number().int().min(1).max(MAX_HISTORY).default(10) }),
  output: orderHistorySchema,
  annotations: READS,
  async run({ ctx, services }, { limit }) {
    return { orders: await services.orders.history(ctx, limit) };
  },
});
