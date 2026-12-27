/**
 * Current weather at a city's centre from Open-Meteo: free, no key, no account. Any failure means
 * "unknown", and suggestions then go by the time of day alone.
 */
import type { City } from '@twiggy/shared';
import { z } from 'zod';
import { CITY_CENTROIDS } from '../seed/cityCentroids.js';

export type Sky = 'rain' | 'hot' | 'cold' | 'fair';
export type Weather = (city: City) => Promise<Sky | null>;

const KEEP_MS = 30 * 60_000;
/** A failed look is tried again sooner. */
const RETRY_MS = 5 * 60_000;
const TIMEOUT_MS = 2500;

const forecast = z.object({
  current: z.object({
    temperature_2m: z.number(),
    precipitation: z.number(),
    weather_code: z.number(),
  }),
});

/** WMO codes for drizzle, rain, showers and thunderstorms. */
const isRain = (code: number) => (code >= 51 && code <= 67) || (code >= 80 && code <= 99);

export function skyOf({ current }: z.infer<typeof forecast>): Sky {
  if (current.precipitation > 0 || isRain(current.weather_code)) return 'rain';
  if (current.temperature_2m >= 32) return 'hot';
  if (current.temperature_2m <= 18) return 'cold';
  return 'fair';
}

export function createWeather(get: typeof fetch = fetch, now = Date.now): Weather {
  const held = new Map<City, { until: number; sky: Sky | null }>();
  return async (city) => {
    const known = held.get(city);
    if (known && now() < known.until) return known.sky;
    const { lat, lng } = CITY_CENTROIDS[city];
    let sky: Sky | null = null;
    try {
      const res = await get(
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation,weather_code`,
        { signal: AbortSignal.timeout(TIMEOUT_MS) },
      );
      if (res.ok) sky = skyOf(forecast.parse(await res.json()));
    } catch {
      sky = null;
    }
    held.set(city, { until: now() + (sky ? KEEP_MS : RETRY_MS), sky });
    return sky;
  };
}
