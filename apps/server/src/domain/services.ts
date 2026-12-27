/** The one service layer REST, MCP and Genie all call. */
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { createEventBus } from '../events/bus.js';
import { createGroups } from './group.service.js';
import { createSimulator } from '../sim/simulator.js';
import { createAudit } from './audit.service.js';
import { createCarts } from './cart.service.js';
import { createCatalog } from './catalog.service.js';
import { createClock, type Clock } from './clock.js';
import { createPreviews } from './confirmation.service.js';
import { createOrders } from './order.service.js';
import { requireProfile } from './profile.service.js';
import type { Ctx } from './userData.js';

export function createServices({
  db,
  config,
  clock = createClock(config.CLOCK_OVERRIDE_IST),
}: {
  db: Db;
  config: Config;
  /** Business time: opening hours, ETA and peak hours. */
  clock?: Clock;
}) {
  const bus = createEventBus();
  const audit = createAudit(db);
  const catalog = createCatalog({ db, clock });
  const simulator = createSimulator({
    db,
    bus,
    speed: config.SIM_SPEED,
    cancelWindowS: config.CANCEL_WINDOW_SECONDS,
  });
  const preview = createPreviews({ db, clock, catalog, audit });
  const orders = createOrders({ db, clock, catalog, audit, bus, simulator });
  return {
    bus,
    clock,
    audit,
    catalog,
    simulator,
    profile: (ctx: Ctx) => requireProfile(db, ctx),
    carts: createCarts({ db, clock, catalog, audit, bus }),
    preview,
    orders,
    groups: createGroups({ db, clock, catalog, audit, preview, place: orders.place }),
  };
}

export type Services = ReturnType<typeof createServices>;
