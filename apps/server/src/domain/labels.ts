/**
 * The only restaurant-supplied strings that are ever shown are short names and cuisines, and they
 * pass through here on the way out. Descriptions are never shown; the server writes its own.
 */
import { scanText } from '../seed/injectionScanner.js';

const LABEL = /^[\p{L}\p{M}\p{N} &'().,+/-]{1,60}$/u;

export function safeLabel(value: string, fallback: string): string {
  return LABEL.test(value) && scanText(value).length === 0 ? value : fallback;
}

export function generatedDescription(cuisines: readonly string[], city: string): string {
  const kinds = cuisines.map((cuisine) => safeLabel(cuisine, 'Other')).join(', ');
  return `${kinds} restaurant in ${safeLabel(city, 'your city')}`;
}
