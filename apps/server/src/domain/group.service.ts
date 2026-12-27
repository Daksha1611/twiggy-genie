/**
 * Group orders: a host picks a restaurant and shares a code; each person adds their own dishes,
 * checked against their own profile; the host previews and confirms. Ordering goes through the
 * same preview and place as a cart, with the group as the basket.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { GroupView, OrderConstraints, PlaceResult, PreviewView } from '@twiggy/shared';
import { and, eq, getTableColumns, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { groupItems, groupOrders } from '../db/schema.js';
import type { Audit } from './audit.service.js';
import type { Basket, Tx } from './basket.js';
import { cartHash } from './cartHash.js';
import { findDishes, findRestaurant, type Catalog } from './catalog.service.js';
import type { Clock } from './clock.js';
import { DomainError } from './errors.js';
import { safeLabel } from './labels.js';
import { openState } from './hours.js';
import { assertDishSafe, assertOrderable } from './policy/index.js';
import { assertQuantities } from './policy/quantity.js';
import { priceOrder } from './pricing.js';
import { requireProfile } from './profile.service.js';
import type { CartLine } from './types.js';
import type { Ctx, Queries } from './userData.js';

export const GROUP_HOURS = 2;
export const MAX_PEOPLE = 10;

/** No 0, O, 1 or I, so a code can be read out. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from(randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join('');

/** `open` is judged by the database's clock, as expiry was set by it. */
type Group = typeof groupOrders.$inferSelect & { open: boolean };

const notFound = () => new DomainError('GROUP_NOT_FOUND', 'There is no such group order.');
const closed = () =>
  new DomainError('GROUP_CLOSED', 'This group order has been placed or has expired.', {
    hint: 'Ask the host to start a new one.',
  });

async function findGroup(db: Queries, code: string, lock = false): Promise<Group> {
  const query = db
    .select({
      ...getTableColumns(groupOrders),
      open: sql<boolean>`${groupOrders.status} = 'OPEN' and ${groupOrders.expiresAt} > now()`,
    })
    .from(groupOrders)
    .where(eq(groupOrders.code, code.toUpperCase()));
  const [group] = await (lock ? query.for('update') : query);
  if (!group) throw notFound();
  return group;
}

const itemsOf = (db: Queries, groupId: string) =>
  db
    .select({ userId: groupItems.userId, dishId: groupItems.dishId, qty: groupItems.qty })
    .from(groupItems)
    .where(eq(groupItems.groupId, groupId))
    .orderBy(groupItems.userId, groupItems.dishId);

/** The host's group as something to preview and order. */
function groupBasket(code: string): Basket {
  let group: Group;
  let chosen: Awaited<ReturnType<typeof itemsOf>> = [];
  return {
    async lock(tx: Tx, ctx: Ctx) {
      group = await findGroup(tx, code, true);
      if (group.hostUserId !== ctx.userId) {
        throw new DomainError('NOT_GROUP_HOST', 'Only the host can order for the group.');
      }
      if (!group.open) throw closed();
    },
    async read(tx: Tx) {
      chosen = await itemsOf(tx, group.id);
      const dishes = await findDishes(tx, [...new Set(chosen.map((i) => i.dishId))]);
      // Read again each time: a profile may have changed since the dish was added.
      const profiles = new Map<string, Awaited<ReturnType<typeof requireProfile>>>();
      for (const { userId } of chosen) {
        if (!profiles.has(userId))
          profiles.set(userId, await requireProfile(tx as unknown as Db, { userId }));
      }
      const lines = new Map<
        string,
        CartLine & { eaters: NonNullable<CartLine['eaters']>[number][] }
      >();
      for (const { userId, dishId, qty } of chosen) {
        const line = lines.get(dishId) ?? { dish: dishes.get(dishId)!, qty: 0, eaters: [] };
        line.qty += qty;
        line.eaters.push(profiles.get(userId)!);
        lines.set(dishId, line);
      }
      return { restaurantId: group.restaurantId, lines: [...lines.values()] };
    },
    // Who chose what is part of it, and the "group" tag keeps it apart from any cart's.
    hash: (input) =>
      createHash('sha256')
        .update(
          JSON.stringify([
            'group',
            group.id,
            chosen.map((i) => [i.userId, i.dishId, i.qty]),
            cartHash(input),
          ]),
        )
        .digest('hex'),
    async taken(tx: Tx) {
      await tx.update(groupOrders).set({ status: 'PLACED' }).where(eq(groupOrders.id, group.id));
    },
  };
}

export function createGroups(deps: {
  db: Db;
  clock: Clock;
  catalog: Catalog;
  audit: Audit;
  preview: (ctx: Ctx, constraints: OrderConstraints, basket: Basket) => Promise<PreviewView>;
  place: (ctx: Ctx, confirmationId: string | undefined, basket: Basket) => Promise<PlaceResult>;
}) {
  const { db, clock, catalog, audit } = deps;

  async function view(ctx: Ctx, code: string): Promise<GroupView> {
    const group = await findGroup(db, code);
    const restaurant = await findRestaurant(db, group.restaurantId);
    const [menu, chosen] = await Promise.all([
      catalog.menu(ctx, group.restaurantId),
      itemsOf(db, group.id),
    ]);
    const dishes = await findDishes(db, [...new Set(chosen.map((i) => i.dishId))]);
    const ids = [group.hostUserId, ...new Set(chosen.map((i) => i.userId))];
    const people = [...new Set(ids)];
    const avoid = new Set<GroupView['avoid'][number]>();
    for (const userId of people) {
      const { allergens } = await requireProfile(db, { userId });
      for (const allergen of allergens) avoid.add(allergen as GroupView['avoid'][number]);
    }

    const lines = people.map((userId) =>
      chosen
        .filter((i) => i.userId === userId)
        .map((i) => {
          const dish = dishes.get(i.dishId)!;
          return {
            dish_id: dish.id,
            name: safeLabel(dish.nameSafe, `Dish ${dish.id}`),
            qty: i.qty,
            unit_price: dish.price,
            line_total: i.qty * dish.price,
          };
        }),
    );
    const price = priceOrder(lines.flat().map((l) => ({ qty: l.qty, unitPrice: l.unit_price })));
    const subtotals = lines.map((own) => own.reduce((sum, l) => sum + l.line_total, 0));
    // Fees and taxes in proportion to what each chose; the odd rupees fall to the host.
    const extra = price.total - price.subtotal;
    const parts = subtotals.map((s) =>
      price.subtotal ? s + Math.floor((extra * s) / price.subtotal) : 0,
    );
    parts[0]! += price.total - parts.reduce((a, b) => a + b, 0);
    let friend = 0;

    return {
      code: group.code,
      status: group.status === 'PLACED' ? 'PLACED' : group.open ? 'OPEN' : 'EXPIRED',
      is_host: group.hostUserId === ctx.userId,
      restaurant: {
        id: restaurant.id,
        name: safeLabel(restaurant.name, `Restaurant ${restaurant.id}`),
      },
      menu: menu.dishes.map((d) => ({ dish_id: d.id, name: d.name, price: d.price })),
      people: people.map((userId, i) => ({
        label: userId === group.hostUserId ? 'Host' : `Friend ${++friend}`,
        is_you: userId === ctx.userId,
        items: lines[i]!,
        subtotal: subtotals[i]!,
        share: parts[i]!,
      })),
      subtotal: price.subtotal,
      total: price.total,
      avoid: [...avoid].sort(),
    };
  }

  return {
    view,

    async create(ctx: Ctx, restaurantId: string): Promise<GroupView> {
      const profile = await requireProfile(db, ctx);
      const restaurant = await findRestaurant(db, restaurantId);
      const { entries } = await catalog.load();
      assertOrderable({ profile, restaurant, now: clock(), catalog: entries });
      const code = newCode();
      await db.insert(groupOrders).values({
        code,
        hostUserId: ctx.userId,
        restaurantId,
        expiresAt: sql`now() + make_interval(hours => ${GROUP_HOURS})`,
      });
      return view(ctx, code);
    },

    /** Sets how many of a dish the caller wants. It is checked against the caller's own profile. */
    async setItem(ctx: Ctx, code: string, dishId: string, qty: number): Promise<GroupView> {
      const profile = await requireProfile(db, ctx);
      try {
        await db.transaction(async (tx) => {
          const group = await findGroup(tx, code, true);
          if (!group.open) throw closed();
          const mine = and(
            eq(groupItems.groupId, group.id),
            eq(groupItems.userId, ctx.userId),
            eq(groupItems.dishId, dishId),
          );
          if (qty === 0) {
            await tx.delete(groupItems).where(mine);
            return;
          }
          const dish = (await findDishes(tx, [dishId])).get(dishId);
          if (!dish) throw new DomainError('DISH_NOT_FOUND', 'There is no such dish.');
          if (dish.restaurantId !== group.restaurantId) {
            throw new DomainError('DIFFERENT_RESTAURANT', 'This group orders from one restaurant.');
          }
          const restaurant = await findRestaurant(tx, group.restaurantId);
          if (!openState(restaurant, clock()).is_open) {
            throw new DomainError('RESTAURANT_CLOSED', 'The restaurant is closed now.');
          }
          if (!dish.isAvailable) {
            throw new DomainError('DISH_UNAVAILABLE', 'That dish is not available right now.');
          }
          assertDishSafe(profile, dish);

          const others = (await itemsOf(tx, group.id)).filter(
            (i) => !(i.userId === ctx.userId && i.dishId === dishId),
          );
          const people = new Set([group.hostUserId, ctx.userId, ...others.map((i) => i.userId)]);
          if (people.size > MAX_PEOPLE) {
            throw new DomainError('QUANTITY_LIMIT', `A group holds ${MAX_PEOPLE} people.`);
          }
          assertQuantities([
            ...others.map((i) => ({ qty: i.qty, dish: { id: i.dishId } })),
            { qty, dish },
          ]);
          await tx
            .insert(groupItems)
            .values({ groupId: group.id, userId: ctx.userId, dishId, qty })
            .onConflictDoUpdate({
              target: [groupItems.groupId, groupItems.userId, groupItems.dishId],
              set: { qty },
            });
        });
      } catch (error) {
        await audit.refusal(ctx, error);
        throw error;
      }
      return view(ctx, code);
    },

    preview: (ctx: Ctx, code: string) => deps.preview(ctx, {}, groupBasket(code)),

    place: (ctx: Ctx, code: string, confirmationId?: string) =>
      deps.place(ctx, confirmationId, groupBasket(code)),
  };
}

export type Groups = ReturnType<typeof createGroups>;
