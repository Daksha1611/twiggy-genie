/** An order moving to the door: the simulator, restarts, cancelling and the event stream. */
import { cancelResultSchema, trackViewSchema } from '@twiggy/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { orderEvents, orders } from '../../src/db/schema.js';
import { createServices } from '../../src/domain/services.js';
import {
  commerce,
  daytime,
  openStream,
  order,
  pick,
  signedIn,
  until,
  type Commerce,
  type Pick,
  type User,
} from '../helpers/commerce.js';
import { TEST_URL } from '../helpers/database.js';
import { at } from '../unit/fixtures.js';

const DELIVERY = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
/** A cancel window short enough to sit through: accepted at 100 ms, cooking from 400 ms. */
const WINDOW_S = 0.4;

describe.skipIf(!TEST_URL)('order lifecycle', () => {
  let world: Commerce;
  let cheap: Pick;
  let who: User;

  beforeAll(async () => {
    world = await commerce('lifecycle', 1000, WINDOW_S);
    cheap = pick(world.entries, 'Pune', daytime);
    who = await signedIn(world, { diet: 'nonveg', allergens: [], city: 'Pune' });
  }, 60_000);
  afterAll(async () => {
    await world?.close();
  });
  afterEach(async () => {
    await world.services.simulator.stop();
    await world.db.delete(orders);
  });

  const track = async (id: string) =>
    trackViewSchema.parse((await who.agent.get(`/api/orders/${id}`).expect(200)).body);
  const status = async (id: string) =>
    (await world.db.select().from(orders).where(eq(orders.id, id)))[0]!.status;
  const events = (id: string) =>
    world.db.select().from(orderEvents).where(eq(orderEvents.orderId, id)).orderBy(orderEvents.id);
  /** As if it had been placed this long ago. */
  const backdate = (id: string, seconds: number) =>
    world.db
      .update(orders)
      .set({ placedAt: sql`now() - make_interval(secs => ${seconds})` })
      .where(eq(orders.id, id));

  it('reaches DELIVERED at SIM_SPEED=1000, telling the stream each step', async () => {
    const stream = await openStream(await world.baseUrl(), who.cookie);
    expect(stream.status).toBe(200);
    expect(stream.contentType).toContain('text/event-stream');
    world.services.simulator.start(100);
    const placed = await order(who, cheap.dish.id);

    await until(() => stream.statuses().includes('DELIVERED'));
    expect(stream.statuses()).toEqual(DELIVERY);
    expect(stream.events.filter((e) => e.type === 'order_status')).toEqual(
      DELIVERY.map((s) =>
        expect.objectContaining({
          data: expect.objectContaining({ order_id: placed.order_id, status: s }),
        }),
      ),
    );
    expect(stream.events.some((e) => e.type === 'cart_updated')).toBe(true);

    const done = await track(placed.order_id);
    expect(done.status).toBe('DELIVERED');
    expect(done.eta_remaining_min).toBe(0);
    expect(done.timeline.map((t) => t.status)).toEqual(DELIVERY);
    const [row] = await world.db.select().from(orders).where(eq(orders.id, placed.order_id));
    expect(row!.deliveredAt).not.toBeNull();
    await stream.close();
  }, 30_000);

  it('makes up the steps missed while the server was down', async () => {
    const placed = await order(who, cheap.dish.id);
    await backdate(placed.order_id, 3600);
    // A new process: nothing in memory, a simulator that has never seen the order.
    const restarted = createServices({
      db: world.db,
      config: world.config,
      clock: () => at('16:00'),
    });
    restarted.simulator.start(100);
    await until(async () => (await status(placed.order_id)) === 'DELIVERED');
    await restarted.simulator.stop();

    const [row] = await world.db.select().from(orders).where(eq(orders.id, placed.order_id));
    const timeline = await events(placed.order_id);
    expect(timeline.map((e) => e.status)).toEqual(DELIVERY);
    // Each step carries the time it was due, not the time the server came back.
    const [prep, travel] = [row!.etaBreakdown.prep_min!, row!.etaBreakdown.travel_min!];
    const cooking = [prep, prep + travel].map((min) => WINDOW_S + (min * 60) / 1000);
    const due = [WINDOW_S / 4, WINDOW_S, ...cooking].map((s) => s * 1000);
    const after = timeline.slice(1).map((e) => e.at.getTime() - row!.placedAt.getTime());
    after.forEach((ms, i) => expect(Math.abs(ms - due[i]!)).toBeLessThanOrEqual(2));
    expect(row!.deliveredAt).toEqual(timeline.at(-1)!.at);
  });

  it('goes part of the way if only part of the time has passed', async () => {
    const placed = await order(who, cheap.dish.id);
    const [row] = await world.db.select().from(orders).where(eq(orders.id, placed.order_id));
    await world.services.simulator.tick(new Date(row!.placedAt.getTime() + 99));
    expect(await status(placed.order_id)).toBe('PLACED');
    await world.services.simulator.tick(new Date(row!.placedAt.getTime() + 399));
    expect(await status(placed.order_id)).toBe('ACCEPTED');
    await world.services.simulator.tick(new Date(row!.placedAt.getTime() + 400));
    expect(await status(placed.order_id)).toBe('PREPARING');
  });

  it('records each step once, with two simulators running', async () => {
    const placed = await order(who, cheap.dish.id);
    await backdate(placed.order_id, 3600);
    const other = createServices({ db: world.db, config: world.config });
    await Promise.all([world.services.simulator.tick(), other.simulator.tick()]);
    await world.services.simulator.tick();
    expect((await events(placed.order_id)).map((e) => e.status)).toEqual(DELIVERY);
  });

  describe('cancelling', () => {
    const cancel = (id: string) =>
      who.agent.post(`/api/orders/${id}/cancel`).send({ reason: 'changed my mind' });

    it('is allowed while PLACED or ACCEPTED, and stops the order', async () => {
      for (const [seconds, was] of [
        [-60, 'PLACED'],
        [-60, 'ACCEPTED'],
      ] as const) {
        const placed = await order(who, cheap.dish.id);
        // In the future, so no step falls due while the test works.
        await backdate(placed.order_id, seconds);
        if (was === 'ACCEPTED') {
          await world.db
            .update(orders)
            .set({ status: 'ACCEPTED' })
            .where(eq(orders.id, placed.order_id));
        }
        const res = await cancel(placed.order_id).expect(200);
        expect(cancelResultSchema.parse(res.body)).toMatchObject({
          order_id: placed.order_id,
          status: 'CANCELLED',
        });
        await world.services.simulator.tick(new Date(Date.now() + 3_600_000));
        const after = await track(placed.order_id);
        expect(after.status).toBe('CANCELLED');
        expect(after.eta_remaining_min).toBeNull();
        expect(after.timeline.at(-1)!.status).toBe('CANCELLED');
        await cancel(placed.order_id).expect(409);
      }
    });

    it('is refused once the window has closed, even before the simulator has noticed', async () => {
      const placed = await order(who, cheap.dish.id);
      await backdate(placed.order_id, 1);
      const res = await cancel(placed.order_id).expect(409);
      expect(res.body.error.code).toBe('CANCEL_NOT_ALLOWED');
      expect(res.body.error.details.status).not.toBe('CANCELLED');
      expect(res.body.error.details.status).toBe(await status(placed.order_id));
      expect(Date.parse(res.body.error.details.cancellable_until)).toBeLessThan(Date.now());
      expect(res.body.error.message).toContain(res.body.error.details.status);
    });

    it('is refused for an order that does not exist', async () => {
      expect((await cancel('ord_nope').expect(404)).body.error.code).toBe('ORDER_NOT_FOUND');
    });
  });

  it('keeps the cancel window in real seconds, whatever SIM_SPEED is', async () => {
    const placed = await order(who, cheap.dish.id);
    const fast = createServices({
      db: world.db,
      config: { ...world.config, SIM_SPEED: 100_000, CANCEL_WINDOW_SECONDS: 120 },
      clock: () => at('16:00'),
    });
    const ctx = { userId: who.id };
    // A minute in, at a speed that would have delivered it long ago if it scaled the window.
    await backdate(placed.order_id, 60);
    const early = await fast.orders.track(ctx, placed.order_id);
    expect(early.status).toBe('ACCEPTED');
    expect(early.eta_remaining_min).toBe(early.eta_min);
    expect(Date.parse(early.cancellable_until) - Date.parse(early.placed_at)).toBe(120_000);

    await backdate(placed.order_id, 119);
    const cancelled = await fast.orders.cancel(ctx, placed.order_id);
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.cancellable_until).toBeDefined();

    const second = await order(who, cheap.dish.id);
    await backdate(second.order_id, 121);
    await expect(fast.orders.cancel(ctx, second.order_id)).rejects.toMatchObject({
      code: 'CANCEL_NOT_ALLOWED',
    });
  });

  it('tracks the latest order when none is named', async () => {
    await who.agent.get('/api/orders/latest').expect(404);
    await order(who, cheap.dish.id);
    const second = await order(who, cheap.dish.id);
    const latest = await who.agent.get('/api/orders/latest').expect(200);
    expect(latest.body.order_id).toBe(second.order_id);
  });

  it('closes a user’s streams when they sign out', async () => {
    const leaving = await signedIn(world, { diet: 'veg', allergens: [], city: 'Pune' });
    const stream = await openStream(await world.baseUrl(), leaving.cookie);
    await leaving.agent.post('/api/auth/logout').expect(204);
    await until(stream.ended, 5000);
    await stream.close();
  });
});
