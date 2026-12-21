/** Browser tests: `pnpm test:e2e`, with TEST_DATABASE_URL set. */
import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.E2E_PORT ?? 3300);
const url = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  workers: 1,
  use: { baseURL: url, trace: 'retain-on-failure' },
  webServer: {
    command: 'pnpm --filter @twiggy/server exec tsx scripts/e2e-server.ts',
    url: `${url}/healthz`,
    timeout: 120_000,
  },
  projects: [
    { name: 'desktop', use: devices['Desktop Chrome'] },
    { name: 'mobile', use: devices['Pixel 7'] },
  ],
});
