/**
 * What Genie's own words may say beside the cards, and how names are spelt in them. Both are done
 * by code, as a model asked to do it does not always.
 */
import type { PreviewView } from '@twiggy/shared';

/** Names kept for a chat: enough for a long one, small enough to store with it. */
export const MAX_NAMES = 200;

/** `Butter Chicken (Large)` is also called `Butter Chicken`. */
const bare = (name: string) => name.replace(/\s*\(.*\)\s*$/, '');

/** Every restaurant and dish name in a tool result. */
export function namesIn(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) namesIn(item, into);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      if (key === 'name' && typeof item === 'string') into.add(item).add(bare(item));
      else namesIn(item, into);
    }
  }
  return into;
}

/** "Which dish would you like two of?", which only a list of real dishes can answer. */
export function asksWhichDish(question: string): boolean {
  return /\b(which|what)\b[^.?!]{0,30}\b(dish|dishes|item|two of)\b/i.test(question);
}

/** Kept for a chat, as names are. */
export const MAX_PRICES = 300;

const PRICE_FIELDS = new Set(['price', 'unit_price', 'line_total', 'subtotal', 'total']);

/** Every price in a tool result. */
export function pricesIn(value: unknown, into = new Set<number>()): Set<number> {
  if (Array.isArray(value)) {
    for (const item of value) pricesIn(item, into);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      if (PRICE_FIELDS.has(key) && typeof item === 'number') into.add(item);
      else pricesIn(item, into);
    }
  }
  return into;
}

/** The first rupee amount in `options` that no tool gave and nobody said. */
export function inventedPrice(
  options: readonly string[],
  known: ReadonlySet<number>,
  said: string,
): number | undefined {
  const spoken = new Set(
    said
      .replaceAll(/(\d),(?=\d)/g, '$1')
      .match(/\d+/g)
      ?.map(Number),
  );
  return options
    .flatMap((option) => [...option.matchAll(/(?:₹|\brs\.?)\s*(\d[\d,]*)/gi)])
    .map((match) => Number(match[1]!.replaceAll(',', '')))
    .find((price) => !known.has(price) && !spoken.has(price));
}

/** Letters changed, added, dropped or swapped with a neighbour to turn one string into the other. */
function distance(a: string, b: string): number {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [
    i,
    ...Array<number>(b.length).fill(0),
  ]);
  rows[0] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, rows[i - 2]![j - 2]! + 1);
      }
      rows[i]![j] = best;
    }
  }
  return rows[a.length]![b.length]!;
}

const digits = (text: string) => (text.match(/\d+/g) ?? []).join(',');

/** Shorter than this, one letter is too much of the word to be sure of. */
const SHORTEST = 7;

/** Words and spaces only. A name with a bracket is looked for by the part before it. */
const PLAIN = /^[\p{L}\p{M}\p{N}'’ -]+$/u;

/**
 * `text` with names that are nearly right put right: the same number of words, the same numbers
 * ("Dosa Cafe 8" is never read as "Dosa Cafe 18") and a letter or two apart.
 */
export function exactNames(text: string, names: Iterable<string>): string {
  const known = [...new Set(names)].filter((n) => n.length >= SHORTEST && PLAIN.test(n));
  const exact = new Map(known.map((n) => [n.toLowerCase(), n]));
  let result = text;
  // Longest first, so a whole name is put right before a part of it is looked at.
  for (const name of known.sort((a, b) => b.length - a.length)) {
    const words = [...result.matchAll(/[\p{L}\p{M}\p{N}'’-]+/gu)];
    const size = name.split(/\s+/).length;
    const allowed = name.length >= 14 ? 2 : 1;
    for (let i = words.length - size; i >= 0; i--) {
      const start = words[i]!.index;
      const end = words[i + size - 1]!.index + words[i + size - 1]![0].length;
      const found = result.slice(start, end);
      if (found === name) continue;
      const lower = found.toLowerCase();
      const other = exact.get(lower);
      // Already some other name, spelt as it should be.
      if (other && other.toLowerCase() !== name.toLowerCase()) continue;
      if (lower[0] !== name[0]!.toLowerCase() || digits(found) !== digits(name)) continue;
      const off = distance(lower, name.toLowerCase());
      // A plural is not a misspelling.
      if (off > allowed || lower === `${name.toLowerCase()}s`) continue;
      result = result.slice(0, start) + name + result.slice(end);
    }
  }
  return result;
}

const LONGEST_LINE = 120;

/** Says how to go on, in the languages Genie answers in. */
const ASKS = /\b(yes|haan|han|confirm|tap)\b|हाँ|हां/i;

/**
 * The one line said beside a preview card. The model's own words are kept where they add something,
 * such as that a dish was swapped for a milder version of itself; a sentence that repeats what the
 * card shows is dropped, and if nothing is left that asks for a yes, the line is Genie's.
 */
export function cardLine(said: string, preview: PreviewView): string {
  const shown = [
    preview.restaurant.name,
    ...preview.items.flatMap((i) => [i.name, bare(i.name)]),
  ].map((name) => name.toLowerCase());
  const kept = said
    .split(/(?<=[.!?।])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter(
      (sentence) =>
        sentence !== '' &&
        !/[₹\d*|#]|\brs\.?\s|total/i.test(sentence) &&
        !shown.some((name) => sentence.toLowerCase().includes(name)),
    )
    .join(' ');
  // A bare "Yes?" asks for nothing a person can read.
  if (kept.length <= LONGEST_LINE && ASKS.test(kept) && kept.split(/\s+/).length >= 2) return kept;
  return preview.requires_reconfirm
    ? "Here's your order. Tap Yes or type yes, and I'll ask you to confirm twice."
    : "Here's your order. Tap Yes or type yes to place it.";
}
