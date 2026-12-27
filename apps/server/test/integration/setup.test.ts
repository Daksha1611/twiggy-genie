/** A new database is filled at start-up, and a filled one is left alone. */
import { count } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dishes } from '../../src/db/schema.js';
import { prepareDatabase } from '../../src/db/setup.js';
import { TEST_URL, testDatabase } from '../helpers/database.js';

describe.skipIf(!TEST_URL)('database set-up at start', () => {
  let database: Awaited<ReturnType<typeof testDatabase>>;
  beforeAll(async () => {
    database = await testDatabase('setup');
  });
  afterAll(async () => {
    await database?.close();
  });

  it('seeds an empty database, once', async () => {
    const { db } = database;
    expect(await prepareDatabase(db)).toEqual({ seeded: true });
    const [first] = await db.select({ n: count() }).from(dishes);
    expect(first!.n).toBeGreaterThan(100);
    expect(await prepareDatabase(db)).toEqual({ seeded: false });
  });
});
