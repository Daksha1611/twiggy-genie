/** The caller's cart. Every change goes through the policy engine under the cart's lock. */
import type { CartView } from '@twiggy/shared';
import type { Db } from '../db/client.js';
import type { EventBus } from '../events/bus.js';
import type { Audit } from './audit.service.js';
import { findDishes, findRestaurant, type Catalog } from './catalog.service.js';
import type { Clock } from './clock.js';
import { DomainError } from './errors.js';
import { estimateEta } from './eta.js';
import { openState } from './hours.js';
import { safeLabel } from './labels.js';
import { changeCart } from './policy/index.js';
import { unsafeReasons } from './policy/dish.js';
import { priceOrder, reconfirmReasons } from './pricing.js';
import { requireProfile } from './profile.service.js';
import type { CartLine } from './types.js';
import {
  cartItemsOf,
  getCart,
  lockCart,
  removeFromCart,
  writeCart,
  type Ctx,
  type Queries,
} from './userData.js';
import { cartLineView, restaurantView } from './views.js';

export async function cartLines(db: Queries, ctx: Ctx): Promise<CartLine[]> {
  const items = await cartItemsOf(db, ctx);
  const found = await findDishes(
    db,
    items.map((item) => item.dishId),
  );
  return items.map((item) => ({ dish: found.get(item.dishId)!, qty: item.qty }));
}

const notFound = () =>
  new DomainError('DISH_NOT_FOUND', 'There is no such dish.', {
    hint: 'Use a dish id from search_restaurants or get_menu.',
  });

export function createCarts(deps: {
  db: Db;
  clock: Clock;
  catalog: Catalog;
  audit: Audit;
  bus: EventBus;
}) {
  const { db, clock, catalog, audit, bus } = deps;

  async function view(ctx: Ctx): Promise<CartView> {
    const profile = await requireProfile(db, ctx);
    const [cart, lines] = await Promise.all([getCart(db, ctx), cartLines(db, ctx)]);
    const price = priceOrder(lines.map((l) => ({ qty: l.qty, unitPrice: l.dish.price })));
    const base = {
      items: lines.map(cartLineView),
      subtotal: price.subtotal,
      delivery_fee: price.deliveryFee,
      taxes: price.taxes,
      total: price.total,
    };
    if (lines.length === 0 || !cart?.restaurantId) {
      return {
        ...base,
        restaurant: null,
        eta_min: null,
        eta_breakdown: null,
        is_open: null,
        warnings: [],
      };
    }

    const now = clock();
    const restaurant = await findRestaurant(db, cart.restaurantId);
    const open = openState(restaurant, now).is_open;
    const eta = estimateEta({
      from: restaurant,
      to: profile,
      city: restaurant.city,
      prepMin: Math.max(...lines.map((l) => l.dish.prepTimeMin)),
      now,
    });
    const warnings: string[] = [];
    if (restaurant.city !== profile.city) {
      warnings.push(`This restaurant does not deliver to ${profile.city}.`);
    }
    if (!open) warnings.push('The restaurant is closed, so this cart cannot be ordered now.');
    for (const { dish } of lines) {
      const name = safeLabel(dish.nameSafe, `Dish ${dish.id}`);
      if (!dish.isAvailable) warnings.push(`${name} is not available right now.`);
      if (unsafeReasons(profile, dish).length > 0) {
        warnings.push(`${name} does not suit this profile. Remove it before ordering.`);
      }
    }
    if (reconfirmReasons(price.total, profile.budget).length > 0) {
      warnings.push(`A total of ₹${price.total} will need a second confirmation.`);
    }
    return {
      ...base,
      restaurant: restaurantView(restaurant, now),
      eta_min: eta.etaMin,
      eta_breakdown: eta.breakdown,
      is_open: open,
      warnings,
    };
  }

  /** `add` puts more of a dish in; `set` changes how many there are, 0 taking it out. */
  async function change(
    ctx: Ctx,
    input: { dishId: string; qty: number; mode: 'add' | 'set'; replaceCart?: boolean },
  ): Promise<CartView> {
    const { dishId, qty, mode, replaceCart = false } = input;
    const profile = await requireProfile(db, ctx);
    const { entries } = await catalog.load();
    try {
      await db.transaction(async (tx) => {
        await lockCart(tx, ctx);
        const lines = await cartLines(tx, ctx);
        const inCart = lines.find((line) => line.dish.id === dishId);
        if (mode === 'set' && !inCart) {
          throw new DomainError('DISH_NOT_FOUND', 'That dish is not in your cart.', {
            hint: 'Add it with add_to_cart.',
          });
        }
        const dish = inCart?.dish ?? (await findDishes(tx, [dishId])).get(dishId);
        if (!dish) throw notFound();
        const restaurant = await findRestaurant(tx, dish.restaurantId);
        const next = changeCart({ profile, restaurant, now: clock(), catalog: entries }, lines, {
          dish,
          qty,
          mode,
          replaceCart,
        });
        await writeCart(
          tx,
          ctx,
          next[0]?.dish.restaurantId ?? null,
          next.map((line) => ({ dishId: line.dish.id, qty: line.qty })),
        );
      });
    } catch (error) {
      await audit.refusal(ctx, error);
      throw error;
    }
    bus.publish(ctx.userId, { type: 'cart_updated', data: {} });
    return view(ctx);
  }

  /** Taking things out needs no rule check. Without `dishId`, empties the cart. */
  async function remove(ctx: Ctx, dishId?: string): Promise<CartView> {
    const removed = await removeFromCart(db, ctx, dishId);
    if (!removed && dishId !== undefined) {
      throw new DomainError('DISH_NOT_FOUND', 'That dish is not in your cart.');
    }
    if (removed) bus.publish(ctx.userId, { type: 'cart_updated', data: {} });
    return view(ctx);
  }

  return { view, change, remove };
}

export type Carts = ReturnType<typeof createCarts>;
