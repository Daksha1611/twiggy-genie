/**
 * Where an eval user lives: the mean position of the city's restaurants in the dataset, so there is
 * always something nearby. A test checks these against the data.
 */
import { CITIES, type City } from '@twiggy/shared';

export const CITY_CENTROIDS: Record<City, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.968, lng: 77.5871 },
  Mumbai: { lat: 19.059, lng: 72.8782 },
  Delhi: { lat: 28.6225, lng: 77.2146 },
  Hyderabad: { lat: 17.3892, lng: 78.4804 },
  Chennai: { lat: 13.0689, lng: 80.2747 },
  Pune: { lat: 18.5116, lng: 73.8745 },
};

const CITY_ALIASES: Record<string, City> = {
  bangalore: 'Bengaluru',
  bombay: 'Mumbai',
  'new delhi': 'Delhi',
  madras: 'Chennai',
  poona: 'Pune',
};

/** The canonical city name, ignoring case and old spellings; null if we do not serve it. */
export function resolveCity(input: string): City | null {
  const wanted = input.trim().replace(/\s+/g, ' ').toLowerCase();
  return CITIES.find((city) => city.toLowerCase() === wanted) ?? CITY_ALIASES[wanted] ?? null;
}
