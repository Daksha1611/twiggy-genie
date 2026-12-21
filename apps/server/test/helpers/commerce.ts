/** A seeded database, the real app on a real port, and signed-in users, for the REST tests. */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { LanguageModel } from 'ai';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import type { Db } from '../../src/db/client.js';
import { auditLog } from '../../src/db/schema.js';
import { createServices, type Services } from '../../src/domain/services.js';
import type { CatalogEntry, Dish, Restaurant } from '../../src/domain/types.js';
import { loadDataset, type Dataset } from '../../src/seed/adapter.js';
import { seedDatabase } from '../../src/seed/seed.js';
import { at } from '../unit/fixtures.js';
import { testConfig } from './config.js';
import { testDatabase } from './database.js';

export async function commerce(
  suffix: string,
  speed = 1000,
  cancelWindowS = 120,
  /** Adds planted rows to the dataset before it is seeded. */
  plant: (data: Dataset) => Dataset = (data) => data,
) {
  const { db, url, close } = await testDatabase(suffix);
  await seedDatabase(db, plant(await loadDataset()));
  const config = testConfig({
    SIM_SPEED: String(speed),
    CANCEL_WINDOW_SECONDS: String(cancelWindowS),
  });
  /** Business time, held where each test puts it. */
  const clock = { time: '16:00' };
  const services = createServices({ db, config, clock: () => at(clock.time) });
  const { entries } = await services.catalog.load();
  // A new app each time, so one test's requests never count towards another's rate limit.
  const app = (from: Services = services, model?: LanguageModel) =>
    createApp({ db, config, services: from, model });

  let server: Server | undefined;
  async function baseUrl(): Promise<string> {
    server ??= app().listen(0);
    if (!server.listening) await new Promise((done) => server!.once('listening', done));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  return {
    db,
    url,
    config,
    clock,
    services,
    entries,
    app,
    baseUrl,
    async close() {
      services.bus.closeAll();
      await services.simulator.stop();
      server?.closeAllConnections();
      server?.close();
      await close();
    },
  };
}

export type Commerce = Awaited<ReturnType<typeof commerce>>;

export interface Profile {
  diet: string;
  allergens: string[];
  city: string;
  budget?: number;
}

export async function signedIn(world: Commerce, profile: Profile, app = world.app()) {
  const agent = request.agent(app);
  const res = await agent
    .post('/api/auth/signup')
    .send({ email: `${crypto.randomUUID()}@example.test`, password: 'a long password' });
  if (res.status !== 201) throw new Error(`signup ${res.status}`);
  const saved = await agent.put('/api/profile').send(profile);
  if (saved.status !== 200) throw new Error(`profile ${saved.status}`);
  return {
    agent,
    id: res.body.user.id as string,
    cookie: res.headers['set-cookie']![0]!.split(';')[0]!,
  };
}

export type User = Awaited<ReturnType<typeof signedIn>>;

export interface Pick {
  restaurant: Restaurant;
  dish: Dish;
}

/** A dish from the catalog that fits, cheapest first. */
export function pick(
  entries: readonly CatalogEntry[],
  city: string,
  fits: (dish: Dish, restaurant: Restaurant) => boolean = () => true,
): Pick {
  const found = entries
    .filter(({ restaurant }) => restaurant.city === city && restaurant.isActive)
    .flatMap(({ restaurant, dishes }) => dishes.map((dish) => ({ restaurant, dish })))
    .filter(({ dish, restaurant }) => fits(dish, restaurant))
    .sort((a, b) => a.dish.price - b.dish.price || (a.dish.id < b.dish.id ? -1 : 1));
  if (!found[0]) throw new Error(`No such dish in ${city}`);
  return found[0];
}

/** Open from 10:00 to 23:00, as most are. */
export const daytime = (_: Dish, place: Restaurant) =>
  place.opensMin === 600 && place.closesMin === 1380;

export const add = (user: User, dishId: string, quantity = 1, replace = false) =>
  user.agent.post('/api/cart/items').send({ dish_id: dishId, quantity, replace_cart: replace });
export const preview = (user: User, constraints?: Record<string, unknown>) =>
  user.agent.post('/api/orders/preview').send(constraints ? { constraints } : {});
export const place = (user: User, confirmationId?: string) =>
  user.agent.post('/api/orders').send({ confirmation_id: confirmationId });

/** Adds, previews and places, saying yes twice if asked. */
export async function order(user: User, dishId: string, quantity = 1) {
  await add(user, dishId, quantity, true).expect(200);
  const quote = await preview(user).expect(200);
  let res = await place(user, quote.body.confirmation_id);
  if (res.body.status === 'RECONFIRM_REQUIRED') {
    res = await place(user, res.body.confirmation_id);
  }
  if (res.status !== 201) throw new Error(`order ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.order as { order_id: string; total: number; eta_min: number };
}

export const auditKinds = async (db: Db, userId: string) =>
  (await db.select().from(auditLog).where(eq(auditLog.userId, userId)).orderBy(auditLog.id)).map(
    (row) => row.kind,
  );

/** Reads a user's event stream until `done` says so, or the time runs out. */
export async function openStream(base: string, cookie: string) {
  const abort = new AbortController();
  const res = await fetch(`${base}/api/stream`, { headers: { cookie }, signal: abort.signal });
  const events: { type: string; data: Record<string, string> }[] = [];
  let ended = false;
  let text = '';
  const reading = (async () => {
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      text += value;
      const blocks = text.split('\n\n');
      text = blocks.pop()!;
      for (const block of blocks) {
        const type = /^event: (.+)$/m.exec(block)?.[1];
        const data = /^data: (.+)$/m.exec(block)?.[1];
        if (type && data) events.push({ type, data: JSON.parse(data) as Record<string, string> });
      }
    }
    ended = true;
  })().catch(() => {
    ended = true;
  });
  return {
    status: res.status,
    contentType: res.headers.get('content-type'),
    events,
    ended: () => ended,
    statuses: () => events.filter((e) => e.type === 'order_status').map((e) => e.data.status),
    async close() {
      abort.abort();
      await reading;
    },
  };
}

export async function until(check: () => boolean | Promise<boolean>, ms = 20_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('Timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
