/**
 * What a free-text request asks for. A caller may pass just a dish name or the user's whole
 * sentence, so limits said inside it ("under 300", "no peanuts") are read too: dropping one
 * silently would answer a different question.
 */
import type { Allergen } from '@twiggy/shared';
import { normalizeHinglish } from '../../bonus/hinglish.js';
import { canonicalizeAllergens } from '../policy/synonyms.js';
import {
  DESSERT_WORDS,
  MILD_WORDS,
  OPTIONAL_WORDS,
  SPICY_WORDS,
  STOP_WORDS,
  VEG_WORDS,
  sameWord,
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
  /** "no butter chicken": that dish is left out, and nothing is read into its words. */
  withoutDishes: string[];
  /** Every word, for matching a restaurant's name. */
  tokens: string[];
}

const ETA = /\b(?:in|within|under|less than)\s+(\d{1,3})\s*(?:min|mins|minutes?)\b/;
const PRICE =
  /(?:\b(?:under|below|less than|within|upto|up to|max(?:imum)?(?: of)?|budget(?: of)?)\s*(?:₹|rs\.?|inr)?|₹)\s*(\d{2,6})\b/;

const NEGATORS = new Set(['no', 'without', 'avoid', 'avoiding']);
const CONNECTORS = new Set(['and', 'or']);
/** Only "or" carries "no" on to a second dish: "no butter chicken and naan" may well want naan. */
const DISH_CONNECTORS = new Set(['or', 'nor']);
const INTOLERANT = new Set(['intolerant', 'intolerance']);
/** May stand between "no" and the allergen: "no fried peanuts", "without any eggs". */
const FILLERS = new Set([
  ...['any', 'the', 'a', 'an', 'my', 'of', 'kind', 'sort', 'trace', 'please'],
  ...['added', 'more', 'extra', 'fried', 'roasted', 'mixed', 'crushed', 'raw', 'chopped'],
  ...['whole', 'salted'],
]);
/** "I can't eat peanuts" and "do not add egg" say "no". */
const REFUSALS =
  /\b(?:can[’' ]?t|cannot|can not|don[’' ]?t|do not|never)\s+(?:eat|have|want|add|take|tolerate|include|use)\b/g;
/** "my allergies are peanuts" and "allergic: peanuts" say "allergic to". */
const ALLERGY_HEADING =
  /\b(allerg(?:y|ies|ic)|intoleran(?:t|ce))\s*(?::|\bare\b|\bis\b|\bincludes?\b)/g;

/**
 * The words that exclude an allergen after a bare "no" or "without": the allergen's own name, and
 * nuts and seeds, which dish names rarely show. A food that is merely made of one ("no paneer",
 * "no naan", "no prawn") is left out by name instead, so it does not take every dairy or gluten
 * dish with it. "Allergic to", "allergy" and "intolerant" accept any synonym.
 */
const EXPLICIT_ALLERGEN_WORDS = new Set([
  ...['dairy', 'lactose', 'milk', 'gluten', 'wheat', 'soy', 'soya', 'soybean', 'egg', 'anda'],
  ...['shellfish', 'shell fish', 'seafood', 'fish', 'sesame', 'til', 'mustard', 'sarson'],
  ...['peanut', 'groundnut', 'moongphali', 'mungfali', 'nut', 'tree nut', 'pine nut'],
  ...[
    'brazil nut',
    'treenut',
    'crustacean',
    'cashew',
    'kaju',
    'almond',
    'badam',
    'pista',
    'pistachio',
    'walnut',
  ],
  ...['akhrot', 'hazelnut', 'pecan', 'macadamia', 'chestnut'],
]);

function allergensNamed(words: readonly string[]): Allergen[] {
  return canonicalizeAllergens([words.join(' ')]).allergens;
}

/** `dishNames`: each known dish name as words, so that "no <dish>" can be told from "no <food>". */
export function parseQuery(
  query = '',
  dishNames: readonly (readonly string[])[] = [],
): ParsedQuery {
  let text = normalizeHinglish(query);
  const parsed: ParsedQuery = {
    terms: [],
    optional: [],
    dessert: false,
    veg: false,
    jain: false,
    nonveg: false,
    excludeAllergens: [],
    without: [],
    withoutDishes: [],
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
  text = text.replace(REFUSALS, ' no ').replace(ALLERGY_HEADING, '$1 to ');

  // A dish name is never read across punctuation: "no egg, fried rice" is not "no egg fried rice".
  const words: string[] = [];
  const clauseOf: number[] = [];
  for (const [clause, part] of text.split(/[,.;:!?\n]+/).entries()) {
    for (const word of tokenize(part)) {
      words.push(word);
      clauseOf.push(clause);
    }
  }
  const used = new Set<number>();
  const exclude = new Set<Allergen>();
  const use = (from: number, length: number) => {
    for (let i = from; i < from + length; i++) used.add(i);
  };

  /** How many words the longest known dish name starting at `at` takes; 0 if none does. */
  const dishAt = (at: number): number => {
    let longest = 0;
    for (const name of dishNames) {
      if (name.length <= longest) continue;
      const fits = name.every(
        (part, i) => clauseOf[at + i] === clauseOf[at] && sameWord(part, words[at + i] ?? ''),
      );
      if (fits) longest = name.length;
    }
    return longest;
  };

  /**
   * Excludes the allergen named at `at`, one or two words long, and says how many words it took.
   * `explicit`: only a word that names an allergen as such counts.
   */
  const allergenAt = (at: number, explicit: boolean): number => {
    for (const length of [2, 1]) {
      const slice = words.slice(at, at + length);
      if (slice.length < length) continue;
      if (explicit && !EXPLICIT_ALLERGEN_WORDS.has(slice.join(' '))) continue;
      const found = allergensNamed(slice);
      // "tree nut" is two words; "peanut curry" is not.
      if (found.length === 0 || (length === 2 && !EXPLICIT_ALLERGEN_WORDS.has(slice.join(' '))))
        continue;
      for (const allergen of found) exclude.add(allergen);
      use(at, length);
      return length;
    }
    return 0;
  };

  /** "no peanuts or soy", "allergic to milk and eggs": the rest of the list. */
  const allergenList = (from: number, explicit: boolean) => {
    let at = from;
    let length = allergenAt(at, explicit);
    const first = length;
    while (length > 0) {
      at += length;
      if (CONNECTORS.has(words[at] ?? '')) at += 1;
      // A dish that happens to start with an allergen word ends the list.
      length = dishAt(at) > 1 ? 0 : allergenAt(at, explicit);
    }
    return first;
  };

  /**
   * After "allergic to": every item of the list. One we do not know is still left out by name,
   * so that "allergic to kiwi" never becomes a search for kiwi.
   */
  const allergyList = (from: number, named: boolean) => {
    let at = from;
    let unknownAllowed = !named;
    for (let first = true; at < words.length; first = false) {
      while (FILLERS.has(words[at] ?? '')) at += 1;
      // "... and cashew kheer": a dish, but the allergen in its name was still said.
      if (!first && dishAt(at) > 1) {
        const word = words[at]!;
        if (EXPLICIT_ALLERGEN_WORDS.has(word)) {
          for (const allergen of allergensNamed([word])) exclude.add(allergen);
        }
        return;
      }
      let length = allergenAt(at, false);
      if (length > 0) unknownAllowed = false;
      else {
        const word = words[at];
        if (word === undefined || STOP_WORDS.has(word)) return;
        // "my peanut allergy is severe": a remark, neither a food nor a dish to look for.
        if (named && first) used.add(at);
        if (!unknownAllowed) return;
        parsed.without.push(word);
        used.add(at);
        length = 1;
      }
      at += length;
      // Allergens may follow a comma; another unknown food needs an "and".
      if (CONNECTORS.has(words[at] ?? '')) at += 1;
      else unknownAllowed = false;
    }
  };

  /** "a peanut allergy", "peanut and soy free": the words before `end` that name allergens. */
  const allergensBefore = (end: number): boolean => {
    let at = end - 1;
    let any = false;
    while (at >= 0) {
      const pair = words.slice(at - 1, at + 1);
      const length = at > 0 && EXPLICIT_ALLERGEN_WORDS.has(pair.join(' ')) ? 2 : 1;
      const slice = words.slice(at - length + 1, at + 1);
      const found = allergensNamed(slice);
      if (found.length === 0) break;
      for (const allergen of found) exclude.add(allergen);
      use(at - length + 1, length);
      any = true;
      at -= length;
      if (CONNECTORS.has(words[at] ?? '')) at -= 1;
    }
    return any;
  };

  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    const allergicTo =
      (word === 'allergic' || word === 'allergy' || INTOLERANT.has(word)) && words[i + 1] === 'to';
    if (allergicTo) {
      // "my peanut allergy is severe": the allergen came first.
      const named = i > 0 && allergensBefore(i);
      allergyList(i + 2, named);
    } else if (NEGATORS.has(word)) {
      let at = i + 1;
      let length = dishAt(at);
      // A dish called only "Egg" does not turn "no egg" away from the allergen.
      if (length > 1 || (length === 1 && !EXPLICIT_ALLERGEN_WORDS.has(words[at]!))) {
        // "no butter chicken or dal makhani"
        while (length > 0) {
          parsed.withoutDishes.push(words.slice(at, at + length).join(' '));
          use(at, length);
          at += length;
          length = DISH_CONNECTORS.has(words[at] ?? '') ? dishAt(at + 1) : 0;
          if (length > 0) at += 1;
        }
      } else if (allergenList(at, true) === 0) {
        let past = at;
        while (FILLERS.has(words[past] ?? '') && clauseOf[past] === clauseOf[at]) past += 1;
        if (past > at && allergenList(past, true) > 0) {
          for (let filler = at; filler < past; filler++) used.add(filler);
          continue;
        }
        // "no added sugar" is about sugar.
        if (words[at] === 'added') used.add(at++);
        const next = words[at];
        if (next !== undefined && !STOP_WORDS.has(next)) {
          // "no non veg" asks for vegetarian food, not for names without the word.
          if (next === 'nonveg') parsed.veg = true;
          else parsed.without.push(next);
          used.add(at);
        }
      }
    } else if (i > 0 && (word === 'free' || word === 'allergy' || INTOLERANT.has(word))) {
      // "gluten free", "peanut allergy", "lactose intolerant"
      const previous = words[i - 1]!;
      // "sugar free": not a dish to look for.
      if (!allergensBefore(i) && word === 'free' && !STOP_WORDS.has(previous)) {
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
