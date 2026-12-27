/**
 * What an order is made from. Preview and place are the same code for the cart and for a group
 * order: the single-use id, the hash, the second confirmation and the audit do not differ.
 */
import type { Db } from '../db/client.js';
import { cartHash } from './cartHash.js';
import { cartLines } from './cart.service.js';
import type { CartLine } from './types.js';
import { lockCart, writeCart, type Ctx } from './userData.js';

export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface Basket {
  /** Held until the transaction ends, so the contents cannot change under it. */
  lock(tx: Tx, ctx: Ctx): Promise<void>;
  /** Call after `lock`, and before `hash`. */
  read(tx: Tx, ctx: Ctx): Promise<{ restaurantId: string | null; lines: CartLine[] }>;
  /** Ties a confirmation to these contents. No two kinds of basket can share one. */
  hash(input: Parameters<typeof cartHash>[0]): string;
  /** An order has been made of it. */
  taken(tx: Tx, ctx: Ctx): Promise<void>;
}

export const cartBasket: Basket = {
  async lock(tx, ctx) {
    await lockCart(tx, ctx);
  },
  async read(tx, ctx) {
    const { restaurantId } = await lockCart(tx, ctx);
    return { restaurantId, lines: await cartLines(tx, ctx) };
  },
  hash: cartHash,
  taken: (tx, ctx) => writeCart(tx, ctx, null, []),
};
