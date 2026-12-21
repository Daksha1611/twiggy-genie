import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createDb } from './db/client.js';
import { loadDotEnv } from './env.js';

loadDotEnv();
const config = loadConfig();
if (config.CLOCK_OVERRIDE_IST) {
  console.warn(
    `CLOCK_OVERRIDE_IST is set: opening hours and ETA use ${config.CLOCK_OVERRIDE_IST} IST`,
  );
}

const { db, close } = createDb(config.DATABASE_URL);
const server = createApp({ db, config }).listen(config.PORT, (error) => {
  if (error) throw error;
  console.log(`twiggy-server listening on port ${config.PORT}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => void close().then(() => process.exit(0)));
  });
}
