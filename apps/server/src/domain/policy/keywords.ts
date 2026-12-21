import type { Allergen } from '@twiggy/shared';
import { ALLERGEN_SYNONYMS, ALLERGEN_TERMS, orderAllergens } from './synonyms.js';

const LAND_MEAT = [
  'chicken',
  'mutton',
  'lamb',
  'keema',
  'kheema',
  'qeema',
  'beef',
  'pork',
  'bacon',
  'ham',
  'seekh',
  'tangdi',
  'murgh',
  'murg',
  'gosht',
  'maas',
  'boti',
  'paya',
  'nalli',
  'kombdi',
  'kozhi',
  'sausage',
  'salami',
  'pepperoni',
  'prosciutto',
  'chorizo',
  'turkey',
  'duck',
  'quail',
  'venison',
  'meat',
  'meatball',
  'bone',
  'gelatin',
  'gelatine',
  'lard',
];

/** Anything that makes a dish non-vegetarian. Seafood words are shared with the allergen lists. */
export const MEAT_KEYWORDS: readonly string[] = [
  ...LAND_MEAT,
  ...ALLERGEN_SYNONYMS.fish,
  ...ALLERGEN_SYNONYMS.shellfish,
  'seafood',
];

export const EGG_KEYWORDS = ALLERGEN_SYNONYMS.egg;

/** Ingredients a Jain diet excludes. */
export const JAIN_FORBIDDEN_KEYWORDS = [
  'onion',
  'pyaz',
  'pyaaz',
  'piyaz',
  'kanda',
  'shallot',
  'leek',
  'scallion',
  'chive',
  'garlic',
  'lahsun',
  'lehsun',
  'lasun',
  'potato',
  'aloo',
  'batata',
  'ginger',
  'adrak',
  'carrot',
  'gajar',
  'beetroot',
  'radish',
  'mooli',
  'turnip',
  'shalgam',
  'yam',
  'suran',
  'arbi',
  'shakarkand',
  'mushroom',
  'honey',
] as const;

const patterns = new Map<string, RegExp>();

/** Matches whole words only, with an optional plural ending, including y to ies. */
function pattern(keyword: string): RegExp {
  let found = patterns.get(keyword);
  if (!found) {
    const spaced = keyword.replace(/ /g, '[\\s-]+');
    const word = spaced.endsWith('y') ? `${spaced.slice(0, -1)}(?:ys?|ies)` : `${spaced}(?:e?s)?`;
    found = new RegExp(`\\b${word}\\b`, 'i');
    patterns.set(keyword, found);
  }
  return found;
}

export function findKeywords(text: string, keywords: readonly string[]): string[] {
  const clean = text.normalize('NFKC');
  return keywords.filter((keyword) => pattern(keyword).test(clean));
}

/** Allergens suggested by the words in a dish's name and description. */
export function inferAllergens(text: string): Allergen[] {
  const found = findKeywords(text, [...ALLERGEN_TERMS.keys()]);
  return orderAllergens(found.flatMap((term) => ALLERGEN_TERMS.get(term) ?? []));
}
