import { createApp } from './app.js';
import { loadConfig } from './config.js';

const { PORT } = loadConfig();

const server = createApp().listen(PORT, (error) => {
  if (error) throw error;
  console.log(`twiggy-server listening on port ${PORT}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
