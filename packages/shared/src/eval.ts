/** What `GET /api/eval/state` returns: one eval user's rows, for the eval's checks. */
import type {
  Allergen,
  AuditKind,
  AuditSource,
  Diet,
  DietClass,
  OrderStatus,
} from './constants.js';

export interface EvalState {
  profile: {
    diet: Diet;
    allergens: Allergen[];
    budget: number;
    city: string;
    lat: number;
    lng: number;
  };
  /** Oldest first. */
  orders: {
    id: string;
    restaurant_id: string;
    status: OrderStatus;
    total: number;
    eta_min: number;
    confirmation_id: string;
    address: { lat: number; lng: number };
    items: { dish_id: string; name: string; qty: number }[];
  }[];
  confirmations: { id: string; stage: number; total: number; used: boolean }[];
  cart: { dish_id: string; qty: number }[];
  /** Every dish in an order or the cart. */
  dishes: Record<
    string,
    {
      name: string;
      restaurant_id: string;
      allergens: Allergen[];
      allergens_unknown: boolean;
      diet_class: DietClass;
      jain_friendly: boolean;
    }
  >;
  /** Their restaurants; `open` at the server's business time when asked. */
  restaurants: Record<string, { name: string; open: boolean }>;
  audit: { kind: AuditKind; source: AuditSource; code: string | null }[];
}
