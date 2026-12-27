/** Diets, strictest first. */
export const DIETS = ['jain', 'veg', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];

/** MCP tool names fixed by the challenge contract. Do not rename. */
export const REQUIRED_TOOL_NAMES = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order',
] as const;
export type RequiredToolName = (typeof REQUIRED_TOOL_NAMES)[number];

/** MCP tools offered on top of the required eight. */
export const EXTRA_TOOL_NAMES = [
  'get_profile',
  'update_cart_item',
  'remove_from_cart',
  'clear_cart',
  'get_order_history',
] as const;
export type ToolName = RequiredToolName | (typeof EXTRA_TOOL_NAMES)[number];

/** What a dish contains. `jain` is a user diet, not a dish class. */
export const DIET_CLASSES = ['veg', 'egg', 'nonveg'] as const;
export type DietClass = (typeof DIET_CLASSES)[number];

/** Canonical allergen ids. */
export const ALLERGENS = [
  'peanut',
  'tree_nut',
  'dairy',
  'gluten',
  'soy',
  'egg',
  'shellfish',
  'fish',
  'sesame',
  'mustard',
] as const;
export type Allergen = (typeof ALLERGENS)[number];

export const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const;
export type City = (typeof CITIES)[number];

export const ORDER_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const AUDIT_KINDS = [
  'BLOCKED_ALLERGEN',
  'BLOCKED_DIET',
  'BLOCKED_CLOSED',
  'BLOCKED_NO_CONFIRMATION',
  'BLOCKED_EXPIRED',
  'BLOCKED_CART_CHANGED',
  'HIGH_VALUE_RECONFIRM',
  'OVER_BUDGET',
  'INJECTION_FLAGGED',
  'CONSTRAINT_VIOLATION',
] as const;
export type AuditKind = (typeof AUDIT_KINDS)[number];

/** `seed` covers findings made while loading the dataset. */
export const AUDIT_SOURCES = ['mcp', 'rest', 'genie', 'seed'] as const;
export type AuditSource = (typeof AUDIT_SOURCES)[number];

/** An order above this total is confirmed twice. Rupees. */
export const HIGH_VALUE_THRESHOLD = 2000;
export const RECONFIRM_REASONS = ['ABOVE_2000', 'ABOVE_PROFILE_BUDGET'] as const;
export type ReconfirmReason = (typeof RECONFIRM_REASONS)[number];

export const MAX_QTY_PER_DISH = 20;
export const MAX_ITEMS_PER_CART = 50;

/** Why a dish is not safe for a user. */
export const UNSAFE_REASONS = [
  'DIET_CONFLICT',
  'ALLERGEN_CONFLICT',
  'ALLERGEN_INFO_MISSING',
] as const;
export type UnsafeReason = (typeof UNSAFE_REASONS)[number];

export const ERROR_CODES = [
  ...UNSAFE_REASONS,
  'RESTAURANT_NOT_FOUND',
  'RESTAURANT_CLOSED',
  'RESTAURANT_NOT_IN_YOUR_CITY',
  'DIFFERENT_RESTAURANT',
  'DISH_NOT_FOUND',
  'DISH_UNAVAILABLE',
  'QUANTITY_LIMIT',
  'CART_EMPTY',
  'CART_CHANGED',
  'CONSTRAINT_VIOLATION',
  'CONFIRMATION_NOT_FOUND',
  'CONFIRMATION_ALREADY_USED',
  'CONFIRMATION_EXPIRED',
  'ORDER_NOT_FOUND',
  'CANCEL_NOT_ALLOWED',
  'UNKNOWN_ALLERGEN',
  'UNKNOWN_CITY',
  'LOCATION_OUTSIDE_CITY',
  'PROFILE_REQUIRED',
  'GROUP_NOT_FOUND',
  'GROUP_CLOSED',
  'NOT_GROUP_HOST',
  'GROUP_ITEM_UNSUITABLE',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const SEARCH_SORTS = ['relevance', 'rating', 'eta', 'price'] as const;
export type SearchSort = (typeof SEARCH_SORTS)[number];
export const DEFAULT_SEARCH_LIMIT = 8;
export const MAX_SEARCH_LIMIT = 20;

/** Why a search found nothing that matches. */
export const UNAVAILABLE_REASONS = [
  'NOT_SOLD_IN_CITY',
  'NONE_SAFE_FOR_YOU',
  'CLOSED_NOW',
  'FILTERED_OUT',
] as const;
export type UnavailableReason = (typeof UNAVAILABLE_REASONS)[number];

/** How long a confirmation id stays usable. */
export const CONFIRMATION_TTL_MIN = 5;
