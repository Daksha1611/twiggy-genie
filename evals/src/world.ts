/**
 * Where the eval runs: by default its own server on a free local port, over a database of its own
 * that is wiped and seeded each time, with the business clock held at 16:00 IST. With `--target`,
 * a server that is already running.
 */
import { randomBytes } from 'node:crypto';
import type { EvalState } from '@twiggy/shared';
import pg from 'pg';
import { createApp } from '../../apps/server/src/app.js';
import { loadConfig, type Config } from '../../apps/server/src/config.js';
import { connectMcp, type McpSession } from '../../apps/server/src/agent/mcpBridge.js';
import { migrateDatabase, resetDatabase } from '../../apps/server/src/db/admin.js';
import { createDb } from '../../apps/server/src/db/client.js';
import { createServices } from '../../apps/server/src/domain/services.js';
import { loadDotEnv } from '../../apps/server/src/env.js';
import { loadDataset } from '../../apps/server/src/seed/adapter.js';
import { seedDatabase } from '../../apps/server/src/seed/seed.js';
import type { Profile } from './types.js';

export const CLOCK = '16:00';

export interface EvalUser {
  mcp: McpSession;
  state(): Promise<EvalState>;
}

export interface World {
  target: string;
  config: Config;
  newUser(profile: Profile): Promise<EvalUser>;
  close(): Promise<void>;
}

/** Retries what the server's own limit on `/api/eval` turns away. */
async function request(url: string, init: RequestInit): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, init);
    if (res.ok) return res.json();
    if (res.status !== 429 || attempt >= 5) {
      throw new Error(`${url} answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    await new Promise((done) => setTimeout(done, 15_000));
  }
}

function client(target: string, adminKey: string, config: Config, close: World['close']): World {
  return {
    target,
    config,
    close,
    async newUser(profile) {
      const { token } = (await request(`${target}/api/eval/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(profile),
      })) as { token: string };
      return {
        mcp: await connectMcp({ url: `${target}/mcp`, token }),
        state: () =>
          request(`${target}/api/eval/state`, {
            headers: { authorization: `Bearer ${token}`, 'x-eval-admin-key': adminKey },
          }) as Promise<EvalState>,
      };
    },
  };
}

/** `<database>_eval` beside the one `.env` names, made if missing. */
async function ownDatabase(url: string) {
  const target = new URL(url);
  const name = `${decodeURIComponent(target.pathname.slice(1))}_eval`;
  if (!/^\w+$/.test(name)) throw new Error(`Cannot use "${name}" as a database name`);
  target.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: target.href });
  await admin.connect();
  try {
    const found = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (found.rowCount === 0) await admin.query(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.end();
  }
  target.pathname = `/${name}`;
  return target.href;
}

export async function openWorld(target?: string): Promise<World> {
  loadDotEnv();
  if (target) {
    const config = loadConfig();
    if (!config.EVAL_ADMIN_KEY) throw new Error('--target needs that server’s EVAL_ADMIN_KEY');
    return client(target.replace(/\/$/, ''), config.EVAL_ADMIN_KEY, config, async () => {});
  }
  const url = await ownDatabase(loadConfig().DATABASE_URL);
  const adminKey = randomBytes(24).toString('hex');
  const config = loadConfig({
    ...process.env,
    DATABASE_URL: url,
    EVAL_ADMIN_KEY: adminKey,
    ENABLE_EVAL_TOKEN: 'true',
    CLOCK_OVERRIDE_IST: CLOCK,
    NODE_ENV: 'development',
  });
  const { db, close } = createDb(url);
  // Also refuses any database that is not on this machine.
  await resetDatabase(db, url);
  await migrateDatabase(db);
  await seedDatabase(db, await loadDataset());
  const services = createServices({ db, config });
  const server = createApp({ db, config, services, model: null }).listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve).once('error', reject);
  });
  services.simulator.start();
  await services.catalog.load();
  const address = server.address();
  if (typeof address !== 'object' || address === null) throw new Error('No port');
  return client(`http://127.0.0.1:${address.port}`, adminKey, config, async () => {
    services.bus.closeAll();
    server.closeAllConnections();
    server.close();
    await services.simulator.stop();
    await close();
  });
}
