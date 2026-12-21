import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { loadDotEnv } from './env.js';

loadDotEnv();
const { PORT, CLOCK_OVERRIDE_IST } = loadConfig();
if (CLOCK_OVERRIDE_IST) {
  console.warn(`CLOCK_OVERRIDE_IST is set: opening hours and ETA use ${CLOCK_OVERRIDE_IST} IST`);
}

const server = createApp().listen(PORT, (error) => {
  if (error) throw error;
  console.log(`twiggy-server listening on port ${PORT}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
