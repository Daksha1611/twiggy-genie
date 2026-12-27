/** Shapes of the bonus features, shared by the server and the web app. */
import { z } from 'zod';
import { ALLERGENS } from './constants.js';

export const suggestionsSchema = z.object({
  headline: z.string(),
  suggestions: z.array(z.object({ label: z.string(), message: z.string() })).max(3),
});
export type SuggestionsView = z.infer<typeof suggestionsSchema>;

/** `POST /api/group` */
export const createGroupSchema = z.strictObject({ restaurant_id: z.string().min(1).max(20) });
/** `PUT /api/group/:code/items/:dishId`: how many of it you want; 0 takes it out. */
export const groupItemSchema = z.strictObject({ quantity: z.number().int().min(0).max(20) });

const groupLine = z.object({
  dish_id: z.string(),
  name: z.string(),
  qty: z.number().int(),
  unit_price: z.number(),
  line_total: z.number(),
});

/** `GET /api/group/:code`. People are named by role only; no one's email or allergies. */
export const groupViewSchema = z.object({
  code: z.string(),
  status: z.enum(['OPEN', 'PLACED', 'EXPIRED']),
  is_host: z.boolean(),
  restaurant: z.object({ id: z.string(), name: z.string() }),
  /** Only what is safe for you. */
  menu: z.array(z.object({ dish_id: z.string(), name: z.string(), price: z.number() })),
  people: z.array(
    z.object({
      label: z.string(),
      is_you: z.boolean(),
      items: z.array(groupLine),
      subtotal: z.number(),
      /** Their part of the total, fees and taxes shared by what each chose. */
      share: z.number(),
    }),
  ),
  subtotal: z.number(),
  total: z.number(),
  /** Everything anyone here avoids, without saying who. */
  avoid: z.array(z.enum(ALLERGENS)),
});
export type GroupView = z.infer<typeof groupViewSchema>;
