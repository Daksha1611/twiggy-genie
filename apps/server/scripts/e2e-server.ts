/**
 * The real app for the browser tests: a fresh seeded database and, in place of the free LLMs, a
 * model that follows one rule, so a run costs no quota and comes out the same every time. It
 * searches for what the user said, adds the first dish, previews, and says so.
 */
import { MockLanguageModelV4 } from 'ai/test';
import { createApp } from '../src/app.js';
import { createServices } from '../src/domain/services.js';
import { loadDataset } from '../src/seed/adapter.js';
import { seedDatabase } from '../src/seed/seed.js';
import { testConfig } from '../test/helpers/config.js';
import { TEST_URL, testDatabase } from '../test/helpers/database.js';
import { stepStream, type Step } from '../test/helpers/genie.js';

if (!TEST_URL) throw new Error('Set TEST_DATABASE_URL to a database whose name contains "test".');

let calls = 0;
const model = new MockLanguageModelV4({
  doStream: async ({ prompt }) => {
    const said = prompt
      .flatMap((m) => (m.role === 'user' ? m.content : []))
      .flatMap((part) => (part.type === 'text' ? [part.text] : []))
      .at(-1)!;
    const result = prompt
      .flatMap((m) => (m.role === 'tool' ? m.content : []))
      .flatMap((part) => (part.type === 'tool-result' ? [part] : []))
      .at(-1)!;
    const value = (result.output.type === 'json' ? result.output.value : {}) as {
      rows?: unknown[][];
      alternatives?: unknown[][];
    };
    const found = [...(value.rows ?? []), ...(value.alternatives ?? [])][0]?.[0];
    const next: Record<string, Step> = {
      // The state of the cart is what every turn starts with.
      view_cart: { calls: [['search_restaurants', { query: said }]] },
      search_restaurants: found
        ? { calls: [['add_to_cart', { dish_id: found }]] }
        : { text: 'I found nothing like that.' },
      add_to_cart: { calls: [['preview_order']] },
      preview_order: { text: 'Here is your order. Tap Yes to place it.' },
    };
    const step = next[result.toolName] ?? { text: 'Done.' };
    calls += step.calls?.length ?? 0;
    return stepStream(step, calls);
  },
});

const { db, url } = await testDatabase('e2e');
await seedDatabase(db, await loadDataset());
const config = testConfig({
  DATABASE_URL: url,
  CORS_ORIGINS: '',
  CLOCK_OVERRIDE_IST: '16:00',
  SIM_SPEED: '600',
  CANCEL_WINDOW_SECONDS: '8',
  GENIE_USER_RATE_LIMIT: '100',
});
const services = createServices({ db, config });
const port = Number(process.env.E2E_PORT ?? 3300);
createApp({ db, config, services, model }).listen(port, () => {
  services.simulator.start();
  console.log(`e2e server on ${port}`);
});
