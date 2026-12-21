/**
 * What a free-text request asks for. A caller may pass just a dish name or the user's whole
 * sentence, so limits said inside it ("under 300", "no peanuts") are read too: dropping one
 * silently would answer a different question.
 */
import type { Allergen } from '@twiggy/shared';
import { canonicalizeAllergens } from '../policy/synonyms.js';
import {
  DESSERT_WORDS,
  MILD_WORDS,
  OPTIONAL_WORDS,
  SPICY_WORDS,
  STOP_WORDS,
  VEG_WORDS,
  tokenize,
} from './words.js';

export const SPICY_MIN = 3;
export const MILD_MAX = 2;

export interface ParsedQuery {
  /** Words a matching dish must have, in its name, category or cuisine. */
  terms: string[];
  /** Words that raise a match but are never required. */
  optional: string[];
  dessert: boolean;
  veg: boolean;
  jain: boolean;
  nonveg: boolean;
  minSpice?: number;
  maxSpice?: number;
  maxPrice?: number;
  maxEtaMin?: number;
  excludeAllergens: Allergen[];
  /** "no onion", "sugar free": dishes naming it are left out. Only names can be checked. */
  without: string[];
  /** Every word, for matching a restaurant's name. */
  tokens: string[];
}

const ETA = /\b(?:in|within|under|less than)\s+(\d{1,3})\s*(?:min|mins|minutes?)\b/;
const PRICE =
  /(?:\b(?:under|below|less than|within|upto|up to|max(?:imum)?(?: of)?|budget(?: of)?)\s*(?:₹|rs\.?|inr)?|₹)\s*(\d{2,6})\b/;

const NEGATORS = new Set(['no', 'without', 'avoid', 'avoiding']);
const CONNECTORS = new Set(['and', 'or']);

function allergensNamed(words: readonly string[]): Allergen[] {
  return canonicalizeAllergens([words.join(' ')]).allergens;
}

export function parseQuery(query = ''): ParsedQuery {
  let text = query.toLowerCase();
  const parsed: ParsedQuery = {
    terms: [],
    optional: [],
    dessert: false,
    veg: false,
    jain: false,
    nonveg: false,
    excludeAllergens: [],
    without: [],
    tokens: tokenize(query),
  };

  const take = (pattern: RegExp): number | undefined => {
    const found = pattern.exec(text);
    if (!found) return undefined;
    text = `${text.slice(0, found.index)} ${text.slice(found.index + found[0].length)}`;
    return Number(found[1]);
  };
  const eta = take(ETA);
  if (eta !== undefined && eta > 0) parsed.maxEtaMin = eta;
  const price = take(PRICE);
  if (price !== undefined && price > 0) parsed.maxPrice = price;

  const words = tokenize(text);
  const used = new Set<number>();
  const exclude = new Set<Allergen>();

  /** The allergen starting at `at`, one or two words long. */
  const allergenAt = (at: number): number => {
    for (const length of [2, 1]) {
      const slice = words.slice(at, at + length);
      if (slice.length < length) continue;
      const found = allergensNamed(slice);
      // "tree nut" is two words; "peanut curry" is not.
      if (found.length === 0 || (length === 2 && slice[0] !== 'tree' && slice[0] !== 'pine'))
        continue;
      for (const allergen of found) exclude.add(allergen);
      for (let i = at; i < at + length; i++) used.add(i);
      return length;
    }
    return 0;
  };

  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    const allergicTo = (word === 'allergic' || word === 'allergy') && words[i + 1] === 'to';
    if (NEGATORS.has(word) || allergicTo) {
      let at = i + (allergicTo ? 2 : 1);
      let length = allergenAt(at);
      if (length === 0) {
        const next = words[at];
        if (next !== undefined && !STOP_WORDS.has(next)) {
          parsed.without.push(next);
          used.add(at);
        }
        continue;
      }
      // "no peanuts or soy"
      while (length > 0) {
        at += length;
        if (CONNECTORS.has(words[at] ?? '')) at += 1;
        length = allergenAt(at);
      }
    } else if ((word === 'free' || word === 'allergy') && i > 0) {
      // "gluten free", "peanut allergy"
      const previous = words[i - 1]!;
      const found = allergensNamed([previous]);
      for (const allergen of found) exclude.add(allergen);
      if (found.length > 0) used.add(i - 1);
      // "sugar free": not a dish to look for.
      else if (word === 'free' && !STOP_WORDS.has(previous)) {
        parsed.without.push(previous);
        used.add(i - 1);
      }
    }
  }
  parsed.excludeAllergens = [...exclude];

  const optional: string[] = [];
  for (const [i, word] of words.entries()) {
    if (used.has(i) || /^\p{N}+$/u.test(word)) continue;
    if (SPICY_WORDS.has(word)) parsed.minSpice = SPICY_MIN;
    else if (MILD_WORDS.has(word)) parsed.maxSpice = MILD_MAX;
    else if (DESSERT_WORDS.has(word)) parsed.dessert = true;
    else if (VEG_WORDS.has(word)) parsed.veg = true;
    else if (word === 'jain') parsed.jain = true;
    else if (word === 'nonveg') parsed.nonveg = true;
    else if (OPTIONAL_WORDS.has(word)) optional.push(word);
    else if (!STOP_WORDS.has(word)) parsed.terms.push(word);
  }
  // On their own, "special" or "hyderabadi" are what the user is asking for.
  if (parsed.terms.length === 0) parsed.terms = optional;
  else parsed.optional = optional;
  return parsed;
}
