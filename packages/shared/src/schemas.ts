/**
 * Shapes that leave the server. They are strict, so a field nobody listed (raw restaurant text
 * above all) fails validation instead of travelling with the rest.
 */
import { z } from 'zod';
import {
  ALLERGENS,
  DEFAULT_SEARCH_LIMIT,
  DIET_CLASSES,
  DIETS,
  MAX_SEARCH_LIMIT,
  ORDER_STATUSES,
  RECONFIRM_REASONS,
  SEARCH_SORTS,
  UNAVAILABLE_REASONS,
  UNSAFE_REASONS,
} from './constants.js';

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

/* Search and menus. */

export const searchDishSchema = z.strictObject({ ...dishViewSchema.shape, eta_min: minutes });
export type SearchDish = z.infer<typeof searchDishSchema>;

export const searchRestaurantSchema = z.strictObject({
  ...restaurantViewSchema.shape,
  distance_km: z.number().nonnegative(),
  /** For the quickest of the matching dishes. */
  eta_min: minutes,
  eta_breakdown: etaBreakdownSchema,
  matching_dishes: z.array(searchDishSchema),
  matching_count: z.number().int().nonnegative(),
});
export type SearchRestaurant = z.infer<typeof searchRestaurantSchema>;

export const searchResultSchema = z.strictObject({
  city: z.string(),
  /** `none`: nothing matches, and `alternatives` holds other things the user could have. */
  match: z.enum(['exact', 'none']),
  restaurants: z.array(searchRestaurantSchema),
  alternatives: z.array(searchRestaurantSchema),
  unavailable: z
    .strictObject({
      reason: z.enum(UNAVAILABLE_REASONS),
      message: z.string(),
      /** Limits the alternatives do not keep. Diet and allergies are never among them. */
      relaxed: z.array(z.string()),
    })
    .nullable(),
  applied_filters: z.record(
    z.string(),
    z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]),
  ),
  profile_filters: z.strictObject({ diet: z.enum(DIETS), allergens: z.array(z.enum(ALLERGENS)) }),
  note: z.string(),
});
export type SearchResult = z.infer<typeof searchResultSchema>;

export const menuViewSchema = z.strictObject({
  restaurant: restaurantViewSchema,
  /** False for a restaurant in another city: it can be read but not ordered from. */
  delivers_to_you: z.boolean(),
  dishes: z.array(dishViewSchema),
});
export type MenuView = z.infer<typeof menuViewSchema>;

/* Carts and orders. */

export const cartViewSchema = z.strictObject({
  restaurant: restaurantViewSchema.nullable(),
  items: z.array(cartLineViewSchema),
  subtotal: rupees,
  delivery_fee: rupees,
  taxes: rupees,
  total: rupees,
  eta_min: minutes.nullable(),
  eta_breakdown: etaBreakdownSchema.nullable(),
  is_open: z.boolean().nullable(),
  /** Anything that would stop this cart from being ordered, or needs a second yes. */
  warnings: z.array(z.string()),
});
export type CartView = z.infer<typeof cartViewSchema>;

const timestampText = z.iso.datetime();

export const previewViewSchema = z.strictObject({
  confirmation_id: z.string(),
  expires_at: timestampText,
  ...quoteViewSchema.shape,
  next_step: z.string(),
});
export type PreviewView = z.infer<typeof previewViewSchema>;

export const orderViewSchema = z.strictObject({
  order_id: z.string(),
  status: z.enum(ORDER_STATUSES),
  restaurant: z.strictObject({ id: z.string(), name: z.string() }),
  items: z.array(
    z.strictObject({
      dish_id: z.string(),
      name: z.string(),
      qty: z.number().int().positive(),
      unit_price: rupees,
      line_total: rupees,
    }),
  ),
  subtotal: rupees,
  delivery_fee: rupees,
  taxes: rupees,
  total: rupees,
  eta_min: minutes,
  placed_at: timestampText,
  /** cancel_order works until this time, while the order is PLACED or ACCEPTED. */
  cancellable_until: timestampText,
});
export type OrderView = z.infer<typeof orderViewSchema>;

export const trackViewSchema = z.strictObject({
  ...orderViewSchema.shape,
  timeline: z.array(z.strictObject({ status: z.enum(ORDER_STATUSES), at: timestampText })),
  /** True while cancel_order would still work. */
  can_cancel: z.boolean(),
  /** Cooking and travel left, in the order's own minutes; 0 once delivered, null once cancelled. */
  eta_remaining_min: minutes.nullable(),
});
export type TrackView = z.infer<typeof trackViewSchema>;

export const cancelResultSchema = z.strictObject({
  order_id: z.string(),
  status: z.literal('CANCELLED'),
  cancellable_until: timestampText,
});
export type CancelResult = z.infer<typeof cancelResultSchema>;

export const placeResultSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('PLACED'), order: orderViewSchema }),
  z.strictObject({
    status: z.literal('RECONFIRM_REQUIRED'),
    confirmation_id: z.string(),
    expires_at: timestampText,
    total: rupees,
    reasons: z.array(z.enum(RECONFIRM_REASONS)),
    message: z.string(),
  }),
]);
export type PlaceResult = z.infer<typeof placeResultSchema>;

/* Shapes only the MCP tools return. */

export const profileOutputSchema = z.strictObject({
  diet: z.enum(DIETS),
  allergens: z.array(z.enum(ALLERGENS)),
  budget: rupees,
  city: z.string(),
  /** As the user typed it; empty when only the city is known. */
  address: z.string(),
});
export type ProfileOutput = z.infer<typeof profileOutputSchema>;

export const cartResultSchema = z.strictObject({ cart: cartViewSchema });

/**
 * `placeResultSchema` as one object, which MCP requires of an output schema. `order` comes with
 * PLACED; the other optional fields come with RECONFIRM_REQUIRED.
 */
export const placeOutputSchema = z.strictObject({
  status: z.enum(['PLACED', 'RECONFIRM_REQUIRED']),
  message: z.string(),
  order: orderViewSchema.optional(),
  confirmation_id: z.string().optional(),
  expires_at: timestampText.optional(),
  total: rupees.optional(),
  reasons: z.array(z.enum(RECONFIRM_REASONS)).optional(),
});
export type PlaceOutput = z.infer<typeof placeOutputSchema>;

/** What the user tends to order (PLAN.md section 8.3). */
export const usualSchema = z.strictObject({
  restaurant: z.strictObject({ id: z.string(), name: z.string() }),
  items: z.array(
    z.strictObject({ dish_id: z.string(), name: z.string(), qty: z.number().int().positive() }),
  ),
  /** What it cost last time. */
  total: rupees,
  times_ordered: z.number().int().positive(),
});
export type Usual = z.infer<typeof usualSchema>;

export const orderHistorySchema = z.strictObject({
  orders: z.array(orderViewSchema),
  /** Present only when there is one. */
  usual: usualSchema.optional(),
});

/** What a failed tool call says, as JSON in its text block. */
export const toolErrorSchema = z.strictObject({
  error: z.strictObject({
    code: z.string(),
    message: z.string(),
    hint: z.string(),
    details: z.record(z.string(), z.unknown()),
  }),
});
export type ToolError = z.infer<typeof toolErrorSchema>;

/* Request bodies. */

/**
 * The database cannot store NUL, and no field needs control characters beyond line breaks. Checked
 * in code, not as a JSON-schema pattern: `\p{…}` is not understood by every MCP client.
 */
export const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((v) => /^(?:\P{Cc}|[\t\n\r])*$/u.test(v), 'Control characters are not allowed.');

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

/** A query string gives text; a JSON body or a tool call gives the real type. */
const flag = z.preprocess(
  (value) => (value === 'true' ? true : value === 'false' ? false : value),
  z.boolean(),
);
const numeric = (schema: z.ZodNumber) =>
  z.preprocess(
    (value) => (typeof value === 'string' && value.trim() !== '' ? Number(value) : value),
    schema,
  );
const names = z.preprocess(
  (value) => (typeof value === 'string' ? value.split(',').filter((v) => v.trim()) : value),
  allergenNames,
);
const spice = numeric(z.number().int().min(0).max(5));

export const searchParamsSchema = z.strictObject({
  query: text(300).optional(),
  cuisine: text(40).optional(),
  veg_only: flag.optional(),
  max_price: numeric(z.number().positive()).optional(),
  min_rating: numeric(z.number().min(0).max(5)).optional(),
  max_eta_min: numeric(z.number().positive()).optional(),
  min_spice: spice.optional(),
  max_spice: spice.optional(),
  exclude_allergens: names.optional(),
  open_now: flag.default(true),
  sort: z.enum(SEARCH_SORTS).default('relevance'),
  limit: numeric(z.number().int().min(1).max(MAX_SEARCH_LIMIT)).default(DEFAULT_SEARCH_LIMIT),
});
export type SearchParams = z.input<typeof searchParamsSchema>;

export const menuParamsSchema = z.strictObject({ include_unsafe: flag.default(false) });

const id = text(100).min(1);
/** Any whole number is read here; the cart rules say what is too many. */
const quantity = z.number().int().min(-1000).max(1000);

export const addToCartSchema = z.strictObject({
  dish_id: id,
  quantity: quantity.default(1),
  replace_cart: z.boolean().default(false),
});

/** 0 takes the dish out. */
export const updateCartItemSchema = z.strictObject({ quantity: quantity.min(0) });

export const previewSchema = z.strictObject({ constraints: orderConstraintsSchema.optional() });

/** A missing id is refused by the order rules, which also record the attempt. */
export const placeOrderSchema = z.strictObject({ confirmation_id: text(100).optional() });

export const cancelOrderSchema = z.strictObject({ reason: text(200).default('') });

/* Genie's chat routes. */

const conversationId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

export const chatRequestSchema = z.strictObject({
  conversationId,
  message: text(2000).min(1),
});

/** The "Yes" button: an order's confirmation id, or the id of an order to cancel. */
export const chatConfirmSchema = z
  .strictObject({
    conversationId: conversationId.optional(),
    confirmation_id: text(100).min(1).optional(),
    cancel_order_id: text(100).min(1).optional(),
  })
  .refine((v) => (v.confirmation_id === undefined) !== (v.cancel_order_id === undefined), {
    message: 'Give confirmation_id or cancel_order_id.',
    path: ['confirmation_id'],
  });

export const chatUsualSchema = z.strictObject({ conversationId });

/** Without an id, the chat used last. */
export const chatHistorySchema = z.strictObject({ conversationId: conversationId.optional() });
