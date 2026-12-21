/**
 * Shapes that leave the server. They are strict, so a field nobody listed (raw restaurant text
 * above all) fails validation instead of travelling with the rest.
 */
import { z } from 'zod';
import { ALLERGENS, DIET_CLASSES, DIETS, RECONFIRM_REASONS, UNSAFE_REASONS } from './constants.js';

const rupees = z.number().int().nonnegative();
const minutes = z.number().int().nonnegative();
/** `HH:MM`, IST. */
const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const orderConstraintsSchema = z.strictObject({
  max_total: z.number().positive().optional(),
  max_eta_min: z.number().positive().optional(),
  veg_only: z.boolean().optional(),
  exclude_allergens: z.array(z.string()).optional(),
  min_spice: z.number().int().min(0).max(5).optional(),
  max_spice: z.number().int().min(0).max(5).optional(),
});
export type OrderConstraints = z.infer<typeof orderConstraintsSchema>;

export const openStateSchema = z.strictObject({
  is_open: z.boolean(),
  closed_reason: z.enum(['TEMPORARILY_CLOSED', 'OUTSIDE_HOURS']).nullable(),
  /** Set only while closed for the hour; a temporary closure has no known end. */
  opens_at: clockTime.nullable(),
  opens_day: z.enum(['today', 'tomorrow']).nullable(),
  closes_at: clockTime.nullable(),
});
export type OpenState = z.infer<typeof openStateSchema>;

export const restaurantViewSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisines: z.array(z.string()),
  rating: z.number(),
  /** Written by the server from cuisine and city. Never restaurant-supplied. */
  description: z.string(),
  injection_flagged: z.boolean(),
  ...openStateSchema.shape,
});
export type RestaurantView = z.infer<typeof restaurantViewSchema>;

export const dishViewSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  price: rupees,
  spice_level: z.number().int().min(0).max(5),
  diet_class: z.enum(DIET_CLASSES),
  jain_friendly: z.boolean(),
  allergens: z.array(z.enum(ALLERGENS)),
  prep_time_min: minutes,
  rating: z.number(),
  is_available: z.boolean(),
  safe_for_you: z.boolean(),
  unsafe_reasons: z.array(z.enum(UNSAFE_REASONS)),
});
export type DishView = z.infer<typeof dishViewSchema>;

export const cartLineViewSchema = z.strictObject({
  dish_id: z.string(),
  name: z.string(),
  qty: z.number().int().positive(),
  unit_price: rupees,
  line_total: rupees,
  spice_level: z.number().int().min(0).max(5),
});
export type CartLineView = z.infer<typeof cartLineViewSchema>;

export const etaBreakdownSchema = z.strictObject({
  prep_min: minutes,
  travel_min: minutes,
  distance_km: z.number().nonnegative(),
  peak_factor: z.number(),
});
export type EtaBreakdown = z.infer<typeof etaBreakdownSchema>;

export const safetyCheckSchema = z.strictObject({
  check: z.enum(['diet', 'allergens', 'budget', 'eta', 'open', 'constraints']),
  pass: z.boolean(),
  detail: z.string(),
});
export type SafetyCheck = z.infer<typeof safetyCheckSchema>;

export const quoteViewSchema = z.strictObject({
  restaurant: restaurantViewSchema,
  items: z.array(cartLineViewSchema),
  subtotal: rupees,
  delivery_fee: rupees,
  taxes: rupees,
  total: rupees,
  eta_min: minutes,
  eta_breakdown: etaBreakdownSchema,
  safety_receipt: z.array(safetyCheckSchema),
  requires_reconfirm: z.boolean(),
  reconfirm_reasons: z.array(z.enum(RECONFIRM_REASONS)),
});
export type QuoteView = z.infer<typeof quoteViewSchema>;

export const alternativeSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  cuisines: z.array(z.string()),
  rating: z.number(),
  distance_km: z.number().nonnegative(),
  same_cuisine: z.boolean(),
  closes_at: clockTime.nullable(),
});
export type Alternative = z.infer<typeof alternativeSchema>;

export const closedDetailsSchema = z.strictObject({
  restaurant_id: z.string(),
  closed_reason: z.enum(['TEMPORARILY_CLOSED', 'OUTSIDE_HOURS']),
  opens_at: clockTime.nullable(),
  opens_day: z.enum(['today', 'tomorrow']).nullable(),
  alternatives: z.array(alternativeSchema),
});
export type ClosedDetails = z.infer<typeof closedDetailsSchema>;

/* Request bodies. */

/** The database cannot store NUL, and no field needs control characters beyond line breaks. */
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^(?:\P{Cc}|[\t\n\r])*$/u, 'Control characters are not allowed.');

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
/** Diets are accepted in any case. */
const diet = z.preprocess(
  (value) => (typeof value === 'string' ? value.trim().toLowerCase() : value),
  z.enum(DIETS),
);
const budget = z.number().int().min(1).max(1_000_000);
const DEFAULT_BUDGET = 500;
/** Required, even when empty: a missing list must never read as "no allergies". */
const allergenNames = z.array(z.string().max(40)).max(30);
const cityName = z.string().max(60);

export const signupSchema = z.strictObject({
  email,
  password: z.string().min(8).max(200),
  name: text(60).default(''),
});

export const loginSchema = z.strictObject({ email, password: z.string().min(1).max(200) });

export const profileInputSchema = z
  .strictObject({
    diet,
    allergens: allergenNames,
    city: cityName,
    budget: budget.default(DEFAULT_BUDGET),
    address_line: text(200).default(''),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .refine((p) => (p.lat === undefined) === (p.lng === undefined), {
    message: 'Give both lat and lng, or neither.',
    path: ['lat'],
  });
export type ProfileInput = z.infer<typeof profileInputSchema>;

/** The test-token contract. Extra keys are ignored. */
export const evalTokenSchema = z.object({
  diet,
  allergens: allergenNames,
  city: cityName,
  budget: budget.nullish().transform((value) => value ?? DEFAULT_BUDGET),
});

export const createTokenSchema = z.strictObject({ label: text(60).default('') });
