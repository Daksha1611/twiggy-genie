/** Schema management: applying migrations and wiping a development database. */
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Db } from './client.js';

const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export async function migrateDatabase(db: Db): Promise<void> {
  await migrate(db, { migrationsFolder });
}

/** Wiping a database is only automatic when it is on this machine. */
export function assertResettable(url: string, env: NodeJS.ProcessEnv = process.env): void {
  const parsed = new URL(url);
  // A `host` query parameter overrides the host in the URL.
  const host = parsed.searchParams.get('host') ?? parsed.hostname;
  if (LOCAL_HOSTS.has(host) || env.ALLOW_DB_RESET === 'true') return;
  throw new Error(
    `Refusing to wipe the database on ${host}. Set ALLOW_DB_RESET=true if you really mean it.`,
  );
}

/** Drops every table and type, then migrates from nothing. All data is lost. */
export async function resetDatabase(db: Db, url: string): Promise<void> {
  assertResettable(url);
  await db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
  await db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
  await db.execute(sql`CREATE SCHEMA public`);
  await migrateDatabase(db);
}
