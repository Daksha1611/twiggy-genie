/**
 * Previewing an order. The id it returns is the only key to placing one: random, single use, five
 * minutes long, the caller's own, and tied to the exact cart, prices and address shown.
 */
import { randomBytes } from 'node:crypto';
import { CONFIRMATION_TTL_MIN, type OrderConstraints, type PreviewView } from '@twiggy/shared';
import type { Db } from '../db/client.js';
import type { Audit } from './audit.service.js';
import { cartBasket, type Basket } from './basket.js';
import { findRestaurant, type Catalog } from './catalog.service.js';
import type { Clock } from './clock.js';
import { DomainError } from './errors.js';
import { evaluateCart, type Quote } from './policy/index.js';
import { requireProfile } from './profile.service.js';
import type { Profile } from './types.js';
import { createConfirmation, expireConfirmations, type Ctx } from './userData.js';
import { quoteView } from './views.js';

export const newConfirmationId = () => `cnf_${randomBytes(16).toString('hex')}`;

export function quoteHash(
  quote: Quote,
  profile: Pick<Profile, 'lat' | 'lng'> & { addressLine: string },
  basket: Basket,
): string {
  return basket.hash({
    restaurantId: quote.restaurant.id,
    lines: quote.lines.map((l) => ({ dishId: l.dish.id, qty: l.qty, unitPrice: l.dish.price })),
    total: quote.price.total,
    lat: profile.lat,
    lng: profile.lng,
    addressLine: profile.addressLine,
  });
}

export function createPreviews(deps: { db: Db; clock: Clock; catalog: Catalog; audit: Audit }) {
  const { db, clock, catalog, audit } = deps;

  return async function preview(
    ctx: Ctx,
    constraints: OrderConstraints = {},
    basket: Basket = cartBasket,
  ): Promise<PreviewView> {
    const profile = await requireProfile(db, ctx);
    const { entries } = await catalog.load();
    const now = clock();
    try {
      const { row, quote } = await db.transaction(async (tx) => {
        await basket.lock(tx, ctx);
        const { restaurantId, lines } = await basket.read(tx, ctx);
        if (lines.length === 0 || !restaurantId) {
          throw new DomainError('CART_EMPTY', 'The cart is empty.', { hint: 'Add a dish first.' });
        }
        const restaurant = await findRestaurant(tx, restaurantId);
        const quote = evaluateCart(
          { profile, restaurant, now, catalog: entries },
          lines,
          constraints,
        );
        await expireConfirmations(tx, ctx);
        const row = await createConfirmation(
          tx,
          ctx,
          {
            id: newConfirmationId(),
            cartHash: quoteHash(quote, profile, basket),
            restaurantId: restaurant.id,
            total: quote.price.total,
            stage: 1,
            requiresReconfirm: quote.reconfirmReasons.length > 0,
            reconfirmReasons: quote.reconfirmReasons,
            constraints,
          },
          CONFIRMATION_TTL_MIN,
        );
        return { row, quote };
      });
      if (quote.reconfirmReasons.includes('ABOVE_PROFILE_BUDGET')) {
        await audit.record(ctx, 'OVER_BUDGET', {
          total: quote.price.total,
          budget: profile.budget,
        });
      }
      return {
        confirmation_id: row.id,
        expires_at: row.expiresAt.toISOString(),
        ...quoteView(quote, now),
        next_step:
          quote.reconfirmReasons.length > 0
            ? 'This total needs two confirmations. Show the summary and get an explicit yes, then call place_order. It will order nothing and return RECONFIRM_REQUIRED with a new confirmation_id: ask the user again, and only after a second yes call place_order with the new id.'
            : 'Show this summary to the user and get an explicit yes before calling place_order.',
      };
    } catch (error) {
      await audit.refusal(ctx, error);
      throw error;
    }
  };
}
