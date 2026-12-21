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

const SHOWN_RESTAURANTS = 4;
const SHOWN_DISHES = 4;
const SHOWN_MENU = 40;

/** Arrays with named columns take far fewer tokens than repeated keys. */
const DISH_COLUMNS = 'dishes are [id, name, price ₹, spice 0-5, diet]';

const restaurant = (r: SearchRestaurant) => ({
  id: r.id,
  name: r.name,
  cuisines: r.cuisines,
  rating: r.rating,
  eta_min: r.eta_min,
  ...(r.is_open ? {} : { closed: true, opens_at: r.opens_at }),
  dishes: r.matching_dishes
    .slice(0, SHOWN_DISHES)
    .map((d) => [d.id, d.name, d.price, d.spice_level, d.diet_class]),
});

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
export function forModel(name: ToolName, result: McpResult): Record<string, unknown> {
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
        columns: DISH_COLUMNS,
        restaurants: s.restaurants.slice(0, SHOWN_RESTAURANTS).map(restaurant),
        ...(s.unavailable ? { unavailable: s.unavailable } : {}),
        ...(s.alternatives.length
          ? { alternatives: s.alternatives.slice(0, SHOWN_RESTAURANTS).map(restaurant) }
          : {}),
        ...(s.note ? { note: s.note } : {}),
      };
    }
    case 'get_menu': {
      const m = data as MenuView;
      return {
        restaurant: { id: m.restaurant.id, name: m.restaurant.name, open: m.restaurant.is_open },
        delivers_to_you: m.delivers_to_you,
        columns: DISH_COLUMNS,
        dishes: m.dishes
          .filter((d) => d.safe_for_you && d.is_available)
          .slice(0, SHOWN_MENU)
          .map((d) => [d.id, d.name, d.price, d.spice_level, d.diet_class]),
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
        next: 'Tell the user the items, total and time, and ask for a yes. Do not call more tools.',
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
        orders: h.orders.slice(0, 3).map(shortOrder),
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
