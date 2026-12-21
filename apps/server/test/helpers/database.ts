/** Integration tests need a real Postgres: set TEST_DATABASE_URL. Named databases are wiped. */
import pg from 'pg';
import { resetDatabase } from '../../src/db/admin.js';
import { createDb, type Db } from '../../src/db/client.js';
import { loadDotEnv } from '../../src/env.js';

loadDotEnv();
export const TEST_URL = process.env.TEST_DATABASE_URL;

const TEST_NAME = /^\w*test\w*$/;

/**
 * A fresh database of this file's own, beside the one TEST_DATABASE_URL names, so files running
 * at once cannot wipe each other.
 */
export async function testDatabase(
  suffix: string,
): Promise<{ db: Db; url: string; close: () => Promise<void> }> {
  const target = new URL(TEST_URL!);
  const base = decodeURIComponent(target.pathname.slice(1));
  const name = `${base}_${suffix}`;
  if (!TEST_NAME.test(base) || !TEST_NAME.test(name)) {
    throw new Error(`Refusing to wipe "${name}": not a test db`);
  }
  target.pathname = `/${name}`;
  const admin = new URL(target);
  admin.pathname = '/postgres';
  const client = new pg.Client({ connectionString: admin.href });
  await client.connect();
  try {
    const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (found.rowCount === 0) await client.query(`CREATE DATABASE "${name}"`);
  } finally {
    await client.end();
  }
  const { db, close } = createDb(target.href);
  await resetDatabase(db, target.href);
  return { db, url: target.href, close };
}
