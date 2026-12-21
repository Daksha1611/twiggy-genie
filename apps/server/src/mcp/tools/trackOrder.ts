import { text, trackViewSchema } from '@twiggy/shared';
import { z } from 'zod';
import { defineTool, READS } from '../tool.js';

export const trackOrder = defineTool({
  name: 'track_order',
  title: 'Track an order',
  description:
    'Where an order is: status (PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED or CANCELLED), its timeline, the minutes of cooking and travel left, and whether it can still be cancelled (can_cancel, cancellable_until). Without order_id, the latest order.',
  input: z.strictObject({ order_id: text(100).min(1).optional() }),
  output: trackViewSchema,
  annotations: READS,
  run: ({ ctx, services }, { order_id }) => services.orders.track(ctx, order_id),
});
