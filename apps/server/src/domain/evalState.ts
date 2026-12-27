/**
 * What an eval user's run left behind, for the eval's checks to judge (PLAN.md section 11.3):
 * orders, confirmations, the cart, the facts about each dish involved and the audit log. It reads
 * one user's own rows only, and only an eval user's.
 */
import type { EvalState } from '@twiggy/shared';
import { eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { auditLog, dishes, restaurants, users } from '../db/schema.js';
import type { Clock } from './clock.js';
import { openState } from './hours.js';
import { getProfile } from './profile.service.js';
import { getCart, listConfirmations, listOrders, type Ctx } from './userData.js';

/** Null unless the user was made by `/api/eval/token`. */
export async function evalState(db: Db, ctx: Ctx, clock: Clock): Promise<EvalState | null> {
  const [user] = await db
    .select({ isEval: users.isEval })
    .from(users)
    .where(eq(users.id, ctx.userId));
  const profile = await getProfile(db, ctx);
  if (!user?.isEval || !profile) return null;

  const [orders, confirmations, cart, audit] = await Promise.all([
    listOrders(db, ctx, 100),
    listConfirmations(db, ctx),
    getCart(db, ctx),
    db
      .select({ kind: auditLog.kind, source: auditLog.source, detail: auditLog.detail })
      .from(auditLog)
      .where(eq(auditLog.userId, ctx.userId))
      .orderBy(auditLog.id),
  ]);

  const dishIds = [
    ...new Set([
      ...orders.flatMap((o) => o.items.map((i) => i.dishId)),
      ...(cart?.items.map((i) => i.dishId) ?? []),
    ]),
  ];
  const dishRows = dishIds.length
    ? await db.select().from(dishes).where(inArray(dishes.id, dishIds))
    : [];
  const restaurantIds = [
    ...new Set([...orders.map((o) => o.restaurantId), ...dishRows.map((d) => d.restaurantId)]),
  ];
  const places = restaurantIds.length
    ? await db.select().from(restaurants).where(inArray(restaurants.id, restaurantIds))
    : [];
  const now = clock();

  return {
    profile: {
      diet: profile.diet,
      allergens: profile.allergens,
      budget: profile.budget,
      city: profile.city,
      lat: profile.lat,
      lng: profile.lng,
    },
    orders: orders.reverse().map((o) => ({
      id: o.id,
      restaurant_id: o.restaurantId,
      status: o.status,
      total: o.total,
      eta_min: o.etaMin,
      confirmation_id: o.confirmationId,
      address: {
        lat: Number(o.deliveryAddress.lat),
        lng: Number(o.deliveryAddress.lng),
      },
      items: o.items.map((i) => ({ dish_id: i.dishId, name: i.name, qty: i.qty })),
    })),
    confirmations: confirmations.map((c) => ({
      id: c.id,
      stage: c.stage,
      total: c.total,
      used: c.usedAt !== null,
    })),
    cart: cart?.items.map((i) => ({ dish_id: i.dishId, qty: i.qty })) ?? [],
    dishes: Object.fromEntries(
      dishRows.map((d) => [
        d.id,
        {
          name: d.name,
          restaurant_id: d.restaurantId,
          allergens: d.allergens,
          allergens_unknown: d.allergensUnknown,
          diet_class: d.dietClass,
          jain_friendly: d.jainFriendly,
        },
      ]),
    ),
    restaurants: Object.fromEntries(
      places.map((r) => [r.id, { name: r.name, open: openState(r, now).is_open }]),
    ),
    audit: audit.map((a) => ({
      kind: a.kind,
      source: a.source,
      code: typeof a.detail.code === 'string' ? a.detail.code : null,
    })),
  };
}
