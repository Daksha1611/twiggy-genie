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
