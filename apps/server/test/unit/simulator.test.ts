import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db/client.js';
import { createEventBus } from '../../src/events/bus.js';
import { createSimulator } from '../../src/sim/simulator.js';

/** Counts the reads of a database that holds no order. */
function emptyDb() {
  const reads = vi.fn(async () => []);
  const db = {
    execute: async () => ({ rows: [{ now: new Date().toISOString() }] }),
    select: () => ({ from: () => ({ where: () => ({ orderBy: reads }) }) }),
  } as unknown as Db;
  return { db, reads };
}

describe('the simulator with nothing to move', () => {
  afterEach(() => vi.useRealTimers());

  it('stops asking the database until an order is placed', async () => {
    vi.useFakeTimers();
    const { db, reads } = emptyDb();
    const simulator = createSimulator({ db, bus: createEventBus(), speed: 1, cancelWindowS: 120 });
    simulator.start(100);

    await vi.advanceTimersByTimeAsync(1000);
    expect(reads).toHaveBeenCalledTimes(1);

    simulator.wake();
    await vi.advanceTimersByTimeAsync(1000);
    expect(reads).toHaveBeenCalledTimes(2);
    await simulator.stop();
  });
});
