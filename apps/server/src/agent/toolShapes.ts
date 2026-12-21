/**
 * How the tools look to Genie's model. The MCP server describes them for a stranger's agent, at
 * length; Genie has its system prompt, and its free quotas are counted in tokens. So each tool
 * gets a line here, and its schema keeps only what is needed to fill it in. The server still
 * checks every call against the full schema.
 */
import type { GENIE_TOOLS } from './mcpBridge.js';

type GenieTool = (typeof GENIE_TOOLS)[number];

export const GENIE_DESCRIPTIONS: Record<GenieTool, string> = {
  search_restaurants:
    'Find dishes safe for the user. Put their own words in "query". match "none" means it is not to be had: alternatives need a yes.',
  get_menu: "One restaurant's safe dishes.",
  add_to_cart: 'Add a dish. replace_cart only after the user agrees.',
  update_cart_item: 'Set a quantity; 0 removes.',
  remove_from_cart: 'Remove a dish.',
  clear_cart: 'Empty the cart.',
  view_cart: 'Read the cart.',
  preview_order:
    'Price the cart and show it for a yes; it orders nothing. constraints: only limits the user stated.',
  track_order: "An order's status; without order_id, the latest.",
  get_order_history: 'Past orders and the usual.',
};

/** Arguments the model never needs: results are cut to a few rows, and closed places are no use. */
const HIDDEN: Partial<Record<GenieTool, string[]>> = {
  search_restaurants: ['limit', 'open_now'],
};

const DROPPED = new Set([
  '$schema',
  'title',
  'description',
  'default',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
]);

function bare(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(bare);
  if (typeof schema !== 'object' || schema === null) return schema;
  return Object.fromEntries(
    Object.entries(schema).flatMap(([key, value]) => {
      if (DROPPED.has(key)) return [];
      // The keys under "properties" are argument names, whatever they are called.
      if (key === 'properties') {
        const properties = Object.entries(value as Record<string, unknown>);
        return [[key, Object.fromEntries(properties.map(([name, s]) => [name, bare(s)]))]];
      }
      return [[key, bare(value)]];
    }),
  );
}

export function slimSchema(name: GenieTool, listed: object): Record<string, unknown> {
  const schema = bare(listed) as { properties?: Record<string, unknown> };
  for (const hidden of HIDDEN[name] ?? []) delete schema.properties?.[hidden];
  return schema;
}
