import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createDb } from './db/client.js';
import { createServices } from './domain/services.js';
import { loadDotEnv } from './env.js';

loadDotEnv();
const config = loadConfig();
if (config.CLOCK_OVERRIDE_IST) {
  console.warn(
    `CLOCK_OVERRIDE_IST is set: opening hours and ETA use ${config.CLOCK_OVERRIDE_IST} IST`,
  );
}

const { db, close } = createDb(config.DATABASE_URL);
const services = createServices({ db, config });
const server = createApp({ db, config, services }).listen(config.PORT, (error) => {
  if (error) throw error;
  console.log(`twiggy-server listening on port ${config.PORT}`);
});
// Catches up on orders that should have moved while the server was down.
services.simulator.start();
// Ready before the first search; if the database is not, the first search tries again.
void services.catalog.load().catch(() => console.warn('Catalog not loaded yet'));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    // An open event stream would otherwise hold the server open.
    services.bus.closeAll();
    server.close(
      () =>
        void services.simulator
          .stop()
          .then(close)
          .then(() => process.exit(0)),
    );
  });
}
