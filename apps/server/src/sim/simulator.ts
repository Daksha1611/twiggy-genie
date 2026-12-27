/**
 * Moves orders along. It runs on real time, never the business clock, which may be held still.
 * The database's clock is used because `placed_at` came from it.
 *
 * With no order in progress the timer asks nothing, so a database that suspends when idle can.
 */
import { sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { moveOrder, ordersInProgress } from '../domain/userData.js';
import type { orders } from '../db/schema.js';
import type { EventBus } from '../events/bus.js';
import { dueSteps, type Timing } from './schedule.js';

export const TICK_MS = 2000;

type Order = typeof orders.$inferSelect;

export async function databaseNow(db: Db): Promise<Date> {
  const { rows } = await db.execute<{ now: string }>(sql`select now() as now`);
  return new Date(rows[0]!.now);
}

export function createSimulator(deps: { db: Db; bus: EventBus } & Timing) {
  const { db, bus, speed, cancelWindowS } = deps;
  const timing: Timing = { speed, cancelWindowS };
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> | undefined;
  /** Whether an order may be in progress. True at start, to catch up after a restart. */
  let pending = true;
  /** Counts wake-ups, so one that arrives during a tick is not lost. */
  let wakes = 0;

  /** Brings one order up to date. Also used before showing or cancelling it, so it is never stale. */
  async function advance(order: Order, now?: Date): Promise<Order> {
    const at = now ?? (await databaseNow(db));
    let current = order;
    for (const step of dueSteps(order, at, timing)) {
      // Someone else moved it on, or it was cancelled.
      if (!(await moveOrder(db, { userId: order.userId }, order.id, step))) break;
      current = { ...current, status: step.to };
      bus.publish(order.userId, {
        type: 'order_status',
        data: { order_id: order.id, status: step.to, at: step.at.toISOString() },
      });
    }
    return current;
  }

  async function tick(now?: Date): Promise<void> {
    const seen = wakes;
    const at = now ?? (await databaseNow(db));
    const inProgress = await ordersInProgress(db);
    if (inProgress.length === 0 && seen === wakes) pending = false;
    for (const order of inProgress) {
      try {
        await advance(order, at);
      } catch (error) {
        // One bad order must not stop the rest.
        console.error('Simulator step failed:', order.id, (error as Error).name);
      }
    }
  }

  return {
    timing,
    advance,
    tick,
    /** Called when an order is placed. */
    wake() {
      wakes++;
      pending = true;
    },
    start(intervalMs = TICK_MS) {
      const run = () => {
        if (!pending) return;
        running ??= tick()
          .catch((error: unknown) => console.error('Simulator failed:', (error as Error).name))
          .finally(() => {
            running = undefined;
          });
      };
      // At once, so a restart catches up without waiting.
      run();
      timer = setInterval(run, intervalMs);
    },
    async stop() {
      clearInterval(timer);
      await running;
    },
  };
}

export type Simulator = ReturnType<typeof createSimulator>;
