/**
 * Makes a hosted database ready as the server starts: there is no shell on a free host to run
 * the commands in. Migrations already applied are skipped, and data is loaded only into an empty
 * database.
 */
import { count } from 'drizzle-orm';
import { DEFAULT_DATA_DIR, loadDataset } from '../seed/adapter.js';
import { seedDatabase } from '../seed/seed.js';
import { migrateDatabase } from './admin.js';
import type { Db } from './client.js';
import { restaurants } from './schema.js';

export async function prepareDatabase(
  db: Db,
  dataDir = DEFAULT_DATA_DIR,
): Promise<{ seeded: boolean }> {
  await migrateDatabase(db);
  const [row] = await db.select({ n: count() }).from(restaurants);
  if (row?.n) return { seeded: false };
  await seedDatabase(db, await loadDataset(dataDir));
  return { seeded: true };
}
