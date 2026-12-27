/**
 * Tool results cut down to what the model needs to choose and to speak, and to one line for the
 * trace. The full results still go to the web app. Free quotas are counted in tokens.
 */
import type {
  CartView,
  MenuView,
  OrderView,
  PreviewView,
  SearchResult,
  SearchRestaurant,
  ToolName,
  TrackView,
  Usual,
} from '@twiggy/shared';
import type { McpResult } from './mcpBridge.js';

/** A search gives the model this many dishes, as flat rows. */
export const SHOWN_ROWS = 5;
const SHOWN_MENU = 30;

/** Arrays with named columns take far fewer tokens than repeated keys. */
const ROW_COLUMNS = '[dish_id, dish, price ₹, spice 0-5, restaurant_id, restaurant, eta_min]';
const MENU_COLUMNS = '[dish_id, dish, price ₹, spice 0-5]';

/**
 * The top dishes of a search. The cart's restaurant comes first, for "from the same place"; then
 * two dishes a place at most, so there is a choice of places while there is room for one.
 */
function rows(restaurants: readonly SearchRestaurant[], cartRestaurant?: string) {
  const places = [...restaurants].sort(
    (a, b) => Number(b.id === cartRestaurant) - Number(a.id === cartRestaurant),
  );
  const picked = new Map<string, unknown[]>();
  for (const each of [2, SHOWN_ROWS]) {
    for (const r of places) {
      const name = r.is_open ? r.name : `${r.name} (closed, opens ${r.opens_at ?? 'later'})`;
      for (const d of r.matching_dishes.slice(0, each)) {
        if (picked.size === SHOWN_ROWS) break;
        picked.set(d.id, [d.id, d.name, d.price, d.spice_level, r.id, name, r.eta_min]);
      }
    }
  }
  return [...picked.values()];
}

export const compactCart = (cart: CartView) =>
  cart.restaurant === null
    ? { items: [], total: 0 }
    : {
        restaurant: { id: cart.restaurant.id, name: cart.restaurant.name },
        items: cart.items.map((i) => ({
          dish_id: i.dish_id,
          name: i.name,
          qty: i.qty,
          unit_price: i.unit_price,
          spice: i.spice_level,
        })),
        total: cart.total,
        eta_min: cart.eta_min,
        ...(cart.warnings.length ? { warnings: cart.warnings } : {}),
      };

const shortOrder = (o: OrderView) => ({
  order_id: o.order_id,
  status: o.status,
  restaurant: o.restaurant.name,
  items: o.items.map((i) => `${i.name} ×${i.qty}`),
  total: o.total,
  placed_at: o.placed_at,
});

/** What the model reads for a tool's result. */
export function forModel(
  name: ToolName,
  result: McpResult,
  cartRestaurant?: string,
): Record<string, unknown> {
  if (!result.ok) {
    const { code, message, hint, details } = result.error;
    const alternatives = (details.alternatives as { id: string; name: string }[] | undefined)
      ?.slice(0, 3)
      .map(({ id, name }) => ({ id, name }));
    return { error: { code, message, hint, ...(alternatives ? { alternatives } : {}) } };
  }
  const data = result.data as unknown;
  switch (name) {
    case 'search_restaurants': {
      const s = data as SearchResult;
      return {
        match: s.match,
        columns: ROW_COLUMNS,
        rows: rows(s.restaurants, cartRestaurant),
        ...(s.unavailable ? { unavailable: s.unavailable } : {}),
        ...(s.alternatives.length ? { alternatives: rows(s.alternatives, cartRestaurant) } : {}),
        ...(s.note ? { note: s.note } : {}),
      };
    }
    case 'get_menu': {
      const m = data as MenuView;
      return {
        restaurant: { id: m.restaurant.id, name: m.restaurant.name, open: m.restaurant.is_open },
        delivers_to_you: m.delivers_to_you,
        columns: MENU_COLUMNS,
        dishes: m.dishes
          .filter((d) => d.safe_for_you && d.is_available)
          .slice(0, SHOWN_MENU)
          .map((d) => [d.id, d.name, d.price, d.spice_level]),
      };
    }
    case 'add_to_cart':
    case 'update_cart_item':
    case 'remove_from_cart':
    case 'clear_cart':
      return { cart: compactCart((data as { cart: CartView }).cart) };
    case 'view_cart':
      return compactCart(data as CartView);
    case 'preview_order': {
      const p = data as PreviewView;
      return {
        restaurant: p.restaurant.name,
        items: p.items.map((i) => `${i.name} ×${i.qty} = ₹${i.line_total}`),
        total: p.total,
        eta_min: p.eta_min,
        requires_reconfirm: p.requires_reconfirm,
        next: 'The user sees this as a card. Reply with one short line asking for a yes and repeat none of it. No more tools.',
      };
    }
    case 'track_order': {
      const t = data as TrackView;
      return { ...shortOrder(t), can_cancel: t.can_cancel, eta_remaining_min: t.eta_remaining_min };
    }
    case 'get_order_history': {
      const h = data as { orders: OrderView[]; usual?: Usual };
      return {
        ...(h.usual ? { usual: h.usual } : {}),
        orders: h.orders.slice(0, 2).map(shortOrder),
      };
    }
    default:
      return result.data;
  }
}

/** One line for the tool trace. */
export function summarize(name: ToolName, result: McpResult): string {
  if (!result.ok) return `${result.error.code}: ${result.error.message}`;
  const data = result.data as unknown;
  switch (name) {
    case 'search_restaurants': {
      const s = data as SearchResult;
      const found = s.match === 'exact' ? s.restaurants : s.alternatives;
      const count = `${found.length} restaurant${found.length === 1 ? '' : 's'}`;
      return s.match === 'exact' ? count : `no match; ${count} with alternatives`;
    }
    case 'get_menu': {
      const m = data as MenuView;
      return `${m.restaurant.name}: ${m.dishes.length} dishes`;
    }
    case 'add_to_cart':
    case 'update_cart_item':
    case 'remove_from_cart':
    case 'clear_cart':
    case 'view_cart': {
      const cart = name === 'view_cart' ? (data as CartView) : (data as { cart: CartView }).cart;
      const count = cart.items.reduce((sum, i) => sum + i.qty, 0);
      return `cart: ${count} item${count === 1 ? '' : 's'}, ₹${cart.total}`;
    }
    case 'preview_order': {
      const p = data as PreviewView;
      return `total ₹${p.total}, ${p.eta_min} min`;
    }
    case 'place_order': {
      const p = data as { status: string; total?: number; order?: OrderView };
      return `${p.status} ₹${p.order?.total ?? p.total}`;
    }
    case 'track_order':
      return (data as TrackView).status;
    case 'cancel_order':
      return 'CANCELLED';
    case 'get_order_history':
      return `${(data as { orders: unknown[] }).orders.length} orders`;
    case 'get_profile':
      return 'profile';
    default:
      return 'done';
  }
}
