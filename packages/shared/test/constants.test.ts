import { describe, expect, it } from 'vitest';
import { REQUIRED_TOOL_NAMES } from '../src/index.js';

describe('tool contract', () => {
  it('lists the eight required MCP tools with their exact names', () => {
    expect([...REQUIRED_TOOL_NAMES].sort()).toEqual([
      'add_to_cart',
      'cancel_order',
      'get_menu',
      'place_order',
      'preview_order',
      'search_restaurants',
      'track_order',
      'view_cart',
    ]);
  });
});
