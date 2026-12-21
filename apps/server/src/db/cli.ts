/** `pnpm db:migrate`, `pnpm db:reset` and `pnpm db:seed`. */
import { loadDotEnv, requireDatabaseUrl } from '../env.js';
import { DEFAULT_DATA_DIR, loadDataset } from '../seed/adapter.js';
import { formatReport, seedDatabase } from '../seed/seed.js';
import { migrateDatabase, resetDatabase } from './admin.js';
import { createDb } from './client.js';

loadDotEnv();

const command = process.argv[2];
const url = requireDatabaseUrl();
const { hostname, port, pathname } = new URL(url);
console.log(`db:${command} on ${hostname}:${port || 5432}${pathname}`);

const { db, close } = createDb(url);
try {
  if (command === 'migrate') {
    await migrateDatabase(db);
    console.log('Migrations applied.');
  } else if (command === 'reset') {
    await resetDatabase(db, url);
    console.log('Database wiped and migrated.');
  } else if (command === 'seed') {
    const dataset = await loadDataset(process.env.DATA_DIR || DEFAULT_DATA_DIR);
    console.log(formatReport(await seedDatabase(db, dataset)));
  } else {
    throw new Error(`Unknown command: ${command}. Use migrate, reset or seed.`);
  }
} finally {
  await close();
}
