import type { Allergen, Diet } from '@twiggy/shared';

export const rupees = (amount: number) => `₹${amount.toLocaleString('en-IN')}`;

export const DIET_LABELS: Record<Diet, string> = {
  jain: 'Jain',
  veg: 'Vegetarian',
  eggetarian: 'Eggetarian',
  nonveg: 'Non-veg',
};

export const allergenLabel = (allergen: Allergen) =>
  allergen === 'tree_nut' ? 'Tree nuts' : allergen.charAt(0).toUpperCase() + allergen.slice(1);

/** `1:05`, for a countdown. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
