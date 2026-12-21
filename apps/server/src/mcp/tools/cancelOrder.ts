import { cancelResultSchema, text } from '@twiggy/shared';
import { z } from 'zod';
import { ACTS, defineTool } from '../tool.js';

export const cancelOrder = defineTool({
  name: 'cancel_order',
  title: 'Cancel an order',
  description:
    'Cancels an order that is still PLACED or ACCEPTED, which lasts until its cancellable_until time. Only when the user asks. CANCEL_NOT_ALLOWED means cooking has started; tell the user the current status from the error details. If they have not said which order, use track_order to find it.',
  input: z.strictObject({
    order_id: text(100).min(1),
    reason: text(200).default('').describe("The user's reason, if given."),
  }),
  output: cancelResultSchema,
  annotations: ACTS,
  run: ({ ctx, services }, { order_id, reason }) => services.orders.cancel(ctx, order_id, reason),
});
