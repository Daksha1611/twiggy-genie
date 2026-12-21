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
