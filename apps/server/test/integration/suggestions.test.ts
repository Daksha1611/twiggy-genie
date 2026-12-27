/** `GET /api/chat/suggestions` and the weather behind it. */
import { suggestionsSchema } from '@twiggy/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { mealAt } from '../../src/bonus/suggestions.js';
import { createWeather, type Sky } from '../../src/bonus/weather.js';
import { at } from '../unit/fixtures.js';
import { commerce, signedIn, type Commerce } from '../helpers/commerce.js';
import { TEST_URL } from '../helpers/database.js';

describe('the meal of the hour', () => {
  it.each([
    ['08:00', 'breakfast'],
    ['13:00', 'lunch'],
    ['17:30', 'snacks'],
    ['20:00', 'dinner'],
    ['23:30', 'late night'],
    ['02:00', 'late night'],
  ])('at %s IST is %s', (time, meal) => expect(mealAt(at(time))).toBe(meal));
});

describe('the weather', () => {
  const answer = (current: object) =>
    vi.fn(async () => new Response(JSON.stringify({ current }))) as unknown as typeof fetch;

  it('reads rain, and asks once while the answer is fresh', async () => {
    let time = 0;
    const get = answer({ temperature_2m: 26, precipitation: 1.2, weather_code: 61 });
    const weather = createWeather(get, () => time);
    expect(await weather('Pune')).toBe('rain');
    time += 29 * 60_000;
    expect(await weather('Pune')).toBe('rain');
    expect(get).toHaveBeenCalledTimes(1);
    time += 2 * 60_000;
    await weather('Pune');
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('is unknown when the service fails or answers nonsense', async () => {
    const down = vi.fn(async () => Promise.reject(new Error('offline')));
    expect(await createWeather(down as unknown as typeof fetch)('Pune')).toBeNull();
    expect(await createWeather(answer({}))('Pune')).toBeNull();
  });
});

describe.skipIf(!TEST_URL)('GET /api/chat/suggestions', () => {
  let world: Commerce;

  beforeAll(async () => {
    world = await commerce('suggestions');
  });
  afterAll(async () => {
    await world?.close();
  });

  async function chips(time: string, sky: Sky | null) {
    world.clock.time = time;
    const app = createApp({
      db: world.db,
      config: world.config,
      services: world.services,
      model: null,
      weather: async () => sky,
    });
    const { agent } = await signedIn(
      world,
      { diet: 'veg', allergens: [], city: 'Pune', budget: 500 },
      app,
    );
    const res = await agent.get('/api/chat/suggestions').expect(200);
    return suggestionsSchema.parse(res.body);
  }

  it('changes with the time of day, and leads with the rain', async () => {
    const lunch = await chips('13:00', null);
    const snacks = await chips('17:30', 'fair');
    const rain = await chips('17:30', 'rain');

    expect(lunch.headline).toBe('Ideas for lunch:');
    expect(lunch.suggestions.length).toBeGreaterThan(0);
    expect(lunch.suggestions).not.toEqual(snacks.suggestions);
    expect(rain.headline).toBe('Raining in Pune. Ideas for snacks:');
    expect(rain.suggestions[0]!.label).toBe('Medu Vada');
    expect(new Set(rain.suggestions.map((s) => s.label)).size).toBe(rain.suggestions.length);
  });

  it('needs a signed-in user', async () => {
    await request(world.app()).get('/api/chat/suggestions').expect(401);
  });
});
