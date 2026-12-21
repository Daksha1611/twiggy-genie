/** Delivery time: preparation plus travel from the restaurant to the user's address. */
import type { City, EtaBreakdown } from '@twiggy/shared';
import { istMinuteOfDay } from './hours.js';

export interface Point {
  lat: number;
  lng: number;
}

export const CITY_SPEED_KMH: Record<City, number> = {
  Bengaluru: 18,
  Mumbai: 18,
  Delhi: 22,
  Hyderabad: 22,
  Chennai: 20,
  Pune: 22,
};

export const HANDOFF_BUFFER_MIN = 5;
export const PEAK_FACTOR = 1.3;
/** Lunch and dinner, as [from, to) in IST minutes. */
const PEAK_WINDOWS = [
  [12 * 60, 14 * 60],
  [19 * 60, 22 * 60],
] as const;

export function haversineKm(a: Point, b: Point): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export function peakFactor(now: Date): number {
  const minute = istMinuteOfDay(now);
  return PEAK_WINDOWS.some(([from, to]) => minute >= from && minute < to) ? PEAK_FACTOR : 1;
}

export function travelMinutes(distanceKm: number, city: string, now: Date): number {
  const speed = CITY_SPEED_KMH[city as City];
  if (!speed) throw new Error(`No delivery speed for city "${city}"`);
  const driving = (distanceKm / speed) * 60 * peakFactor(now);
  // The small subtraction stops floating-point dust from adding a whole minute.
  return Math.ceil(driving - 1e-9) + HANDOFF_BUFFER_MIN;
}

/** Stands in for a restaurant's preparation time before any dish is chosen. */
export function medianPrepMinutes(prepTimes: readonly number[]): number {
  if (prepTimes.length === 0) return 0;
  const sorted = [...prepTimes].sort((a, b) => a - b);
  const middle = sorted.length / 2;
  return sorted.length % 2
    ? sorted[Math.floor(middle)]!
    : Math.ceil((sorted[middle - 1]! + sorted[middle]!) / 2);
}

export function estimateEta(input: {
  from: Point;
  to: Point;
  city: string;
  prepMin: number;
  now: Date;
}): { etaMin: number; distanceKm: number; breakdown: EtaBreakdown } {
  const distanceKm = haversineKm(input.from, input.to);
  const travel = travelMinutes(distanceKm, input.city, input.now);
  return {
    etaMin: input.prepMin + travel,
    distanceKm,
    breakdown: {
      prep_min: input.prepMin,
      travel_min: travel,
      distance_km: Math.round(distanceKm * 100) / 100,
      peak_factor: peakFactor(input.now),
    },
  };
}
