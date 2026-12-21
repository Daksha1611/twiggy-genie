import { profileOutputSchema } from '@twiggy/shared';
import { z } from 'zod';
import { defineTool, READS } from '../tool.js';

export const getProfile = defineTool({
  name: 'get_profile',
  title: 'Get profile',
  description:
    "The user's diet, allergies, budget, city and address. The server already enforces them on every call, so do not ask the user for them. Read them once to explain choices and to search sensibly.",
  input: z.strictObject({}),
  output: profileOutputSchema,
  annotations: READS,
  async run({ ctx, services }) {
    const { diet, allergens, budget, city, addressLine } = await services.profile(ctx);
    return { diet, allergens, budget, city, address: addressLine };
  },
});
