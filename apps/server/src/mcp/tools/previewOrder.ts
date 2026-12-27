import { CONFIRMATION_TTL_MIN, orderConstraintsSchema, previewViewSchema } from '@twiggy/shared';
import { z } from 'zod';
import { defineTool, EDITS } from '../tool.js';

export const previewOrder = defineTool({
  name: 'preview_order',
  title: 'Preview the order',
  description: `Checks and prices the cart and returns the confirmation_id that place_order needs. It orders nothing.

Put every limit the user stated in "constraints"; the preview is refused with CONSTRAINT_VIOLATION if the cart breaks one. Do not loosen a limit to get past that: ask the user. The budget on the user's profile is not such a limit; leave it out unless they stated it in this request.

After it, show the user the items, total, delivery time and safety_receipt, ask for an explicit yes, and end your turn. If requires_reconfirm is true, tell them they will be asked twice. The id works once, for ${CONFIRMATION_TTL_MIN} minutes, only for this exact cart; a new preview replaces it.`,
  input: z.strictObject({
    constraints: orderConstraintsSchema.optional().describe('Limits the user stated, if any.'),
  }),
  output: previewViewSchema,
  annotations: EDITS,
  run: ({ ctx, services }, { constraints }) => services.preview(ctx, constraints),
});
