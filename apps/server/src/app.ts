import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';

/** The built web app is copied here by the Dockerfile. */
const publicDir = fileURLToPath(new URL('../public', import.meta.url));

export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok' });
  });

  if (existsSync(publicDir)) {
    app.use(express.static(publicDir));
  }

  return app;
}
