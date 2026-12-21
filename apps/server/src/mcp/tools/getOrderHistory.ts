import { orderHistorySchema } from '@twiggy/shared';
import { z } from 'zod';
import { findUsual } from '../../agent/usual.js';
import { MAX_HISTORY } from '../../domain/order.service.js';
import { defineTool, READS } from '../tool.js';

export const getOrderHistory = defineTool({
  name: 'get_order_history',
  title: 'Order history',
  description:
    'The user\'s past orders, newest first, and "usual" when there is a clear habit. Use for "my usual" or "the same as last time". Ordering one again still needs add_to_cart, preview_order and a yes.',
  input: z.strictObject({ limit: z.number().int().min(1).max(MAX_HISTORY).default(10) }),
  output: orderHistorySchema,
  annotations: READS,
  async run({ ctx, services }, { limit }) {
    // The habit is read from the whole history, however few orders were asked for.
    const all = await services.orders.history(ctx, MAX_HISTORY);
    const usual = findUsual(all, new Date());
    return { orders: all.slice(0, limit), ...(usual ? { usual } : {}) };
  },
});
