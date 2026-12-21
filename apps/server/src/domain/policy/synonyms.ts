import { ALLERGENS, type Allergen } from '@twiggy/shared';

/** Words that name each allergen, in user input, dataset tokens and dish text. */
export const ALLERGEN_SYNONYMS: Record<Allergen, readonly string[]> = {
  peanut: ['peanut', 'groundnut', 'moongphali', 'mungfali', 'peanut oil', 'satay'],
  tree_nut: [
    'tree nut',
    'treenut',
    'cashew',
    'kaju',
    'almond',
    'badam',
    'pista',
    'pistachio',
    'walnut',
    'akhrot',
    'hazelnut',
    'pecan',
    'macadamia',
    'chestnut',
    'pine nut',
    'brazil nut',
    'praline',
    'marzipan',
    'nutella',
    'dry fruit',
    'dryfruit',
  ],
  dairy: [
    'milk',
    'dairy',
    'lactose',
    'paneer',
    'ghee',
    'butter',
    'makhan',
    'makhani',
    'cream',
    'creamy',
    'malai',
    'curd',
    'dahi',
    'cheese',
    'cheesy',
    'khoya',
    'khoa',
    'mawa',
    'mava',
    'chenna',
    'chhena',
    'doodh',
    'dudh',
    'raita',
    'lassi',
    'yogurt',
    'yoghurt',
    'whey',
    'casein',
    'mozzarella',
    'parmesan',
    'cheddar',
    'feta',
    'ricotta',
    'mascarpone',
    'alfredo',
    'milkshake',
    'buttermilk',
    'chaas',
    'cheesecake',
    'cheeseburger',
    'buttercream',
    'butterscotch',
    'buttery',
    'milky',
    'icecream',
    'kheer',
    'kulfi',
    'rabri',
    'rabdi',
    'basundi',
    'shrikhand',
    'rasmalai',
    'rasgulla',
    'sandesh',
    'kalakand',
    'peda',
    'barfi',
    'burfi',
    'custard',
    'gulab jamun',
  ],
  gluten: [
    'gluten',
    'wheat',
    'maida',
    'atta',
    'semolina',
    'sooji',
    'suji',
    'rava',
    'barley',
    'rye',
    'spelt',
    'bulgur',
    'couscous',
    'dalia',
    'daliya',
    'seitan',
    'flour',
    'bread',
    'naan',
    'roti',
    'chapati',
    'chapatti',
    'paratha',
    'parantha',
    'kulcha',
    'bhatura',
    'bhature',
    'puri',
    'poori',
    'thepla',
    'khakhra',
    'pasta',
    'spaghetti',
    'macaroni',
    'penne',
    'noodle',
    'ramen',
    'udon',
    'vermicelli',
    'sevai',
    'momo',
    'dumpling',
    'samosa',
    'kachori',
    'tortilla',
    'pizza',
    'burger',
    'bun',
    'pav',
    'sandwich',
    'bagel',
    'croissant',
    'cake',
    'pastry',
    'biscuit',
    'cookie',
    'brownie',
    'rusk',
    'toast',
    'crouton',
    'jalebi',
    'malpua',
  ],
  soy: [
    'soy',
    'soya',
    'tofu',
    'soy sauce',
    'soybean',
    'soyabean',
    'soy bean',
    'edamame',
    'miso',
    'tempeh',
    'tamari',
    'shoyu',
  ],
  egg: [
    'egg',
    'anda',
    'ande',
    'mayo',
    'mayonnaise',
    'omelette',
    'omelet',
    'omlette',
    'omlet',
    'frittata',
    'akuri',
    'meringue',
    'albumen',
  ],
  shellfish: [
    'shellfish',
    'shell fish',
    'crustacean',
    'prawn',
    'shrimp',
    'crab',
    'lobster',
    'crayfish',
    'jhinga',
    'jhinge',
    'chingri',
    'kekda',
    'scampi',
    'clam',
    'mussel',
    'oyster',
    'scallop',
    'squid',
    'calamari',
    'octopus',
  ],
  fish: [
    'fish',
    'fishcake',
    'machli',
    'mach',
    'meen',
    'anchovy',
    'tuna',
    'salmon',
    'sardine',
    'mackerel',
    'hilsa',
    'pomfret',
    'surmai',
    'rawas',
    'bangda',
    'bombil',
    'kingfish',
    'cod',
    'basa',
    'trout',
    'tilapia',
    'caviar',
    'worcestershire',
  ],
  sesame: ['sesame', 'gingelly', 'benne', 'til', 'tilgul', 'tahini'],
  mustard: ['mustard', 'sarson', 'rai', 'kasundi', 'dijon'],
};

/** Words that do not say which allergen is meant, so they block every candidate. */
export const AMBIGUOUS_TERMS: Record<string, readonly Allergen[]> = {
  nut: ['peanut', 'tree_nut'],
  nutty: ['peanut', 'tree_nut'],
  seafood: ['shellfish', 'fish'],
  pesto: ['tree_nut', 'dairy'],
};

/** Every known term with the allergens it stands for. */
export const ALLERGEN_TERMS: ReadonlyMap<string, readonly Allergen[]> = new Map([
  ...ALLERGENS.flatMap((id) =>
    [id.replace('_', ' '), ...ALLERGEN_SYNONYMS[id]].map((term) => [term, [id]] as const),
  ),
  ...Object.entries(AMBIGUOUS_TERMS),
]);

export function normalizeTerm(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[_\-\s]+/g, ' ')
    .trim();
}

/** Allergen ids for one token; empty when the token is not recognised. */
export function canonicalizeAllergen(token: string): readonly Allergen[] {
  const term = normalizeTerm(token);
  for (const candidate of [
    term,
    term.replace(/s$/, ''),
    term.replace(/es$/, ''),
    term.replace(/ies$/, 'y'),
  ]) {
    const found = ALLERGEN_TERMS.get(candidate);
    if (found) return found;
  }
  return [];
}

/** Sorts into the canonical order and removes repeats. */
export function orderAllergens(ids: Iterable<Allergen>): Allergen[] {
  const set = new Set(ids);
  return ALLERGENS.filter((id) => set.has(id));
}

export function canonicalizeAllergens(tokens: readonly string[]): {
  allergens: Allergen[];
  unrecognised: string[];
} {
  const found: Allergen[] = [];
  const unrecognised: string[] = [];
  for (const token of tokens) {
    const ids = canonicalizeAllergen(token);
    if (ids.length > 0) found.push(...ids);
    else if (normalizeTerm(token)) unrecognised.push(token);
  }
  return { allergens: orderAllergens(found), unrecognised };
}
