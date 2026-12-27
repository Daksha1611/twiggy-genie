import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

export type Db = NodePgDatabase<typeof schema>;

export function createDb(url: string): { db: Db; close: () => Promise<void> } {
  const pool = new pg.Pool({ connectionString: url });
  // A hosted database closes idle connections when it suspends. Unheard, that would end the process;
  // the pool already opens a new one for the next query.
  pool.on('error', (error) => console.warn('Database connection lost:', error.name));
  return { db: drizzle(pool, { schema }), close: () => pool.end() };
}
