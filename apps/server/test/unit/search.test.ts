/** Dish-level search: matching, synonyms, limits said in words, and what is offered instead. */
import { searchResultSchema, type SearchResult } from '@twiggy/shared';
import { describe, expect, it } from 'vitest';
import { parseQuery } from '../../src/domain/search/query.js';
import { buildIndex, search, type SearchOptions } from '../../src/domain/search/search.js';
import { sameWord, tokenize } from '../../src/domain/search/words.js';
import type { CatalogEntry, Dish, Profile } from '../../src/domain/types.js';
import { at, dish, profile, restaurant } from './fixtures.js';

let next = 9000;
const make = (restaurantId: string, nameSafe: string, over: Partial<Dish> = {}) =>
  dish({ id: `D${next++}`, restaurantId, nameSafe, ...over });

function place(
  id: string,
  name: string,
  cuisine: string,
  menu: [string, Partial<Dish>?][],
  over = {},
): CatalogEntry {
  return {
    restaurant: restaurant({ id, name, cuisines: [cuisine], ...over }),
    dishes: menu.map(([dishName, d]) => make(id, dishName, d)),
  };
}

const catalog: CatalogEntry[] = [
  place('R1', 'Royal Kitchen 1', 'Biryani', [
    ['Paneer Dum Biryani', { price: 240 }],
    ['Hyderabadi Chicken Biryani', { dietClass: 'nonveg', price: 320, spiceLevel: 4 }],
    ['Biryani - Chicken (Large)', { dietClass: 'nonveg', price: 380 }],
    ['Egg Biryani', { dietClass: 'egg', price: 220, allergens: ['egg'] }],
  ]),
  place('R2', 'Desi Darbar 2', 'North Indian', [
    ['Gulab Jamun', { price: 120, spiceLevel: 0, allergens: ['dairy', 'gluten'] }],
    ['Butter Chicken', { dietClass: 'nonveg', price: 300, allergens: ['dairy'] }],
    ['Kadai Paneer', { price: 280, spiceLevel: 3, allergens: ['dairy'] }],
    ['Jeera Rice', { price: 140, spiceLevel: 1 }],
  ]),
  place(
    'R3',
    'Dosa Point 3',
    'South Indian',
    [
      ['Masala Dosa', { price: 160, spiceLevel: 3 }],
      ['Idli Sambar', { price: 110, spiceLevel: 1, allergens: ['peanut'] }],
      ['Payasam', { price: 130, spiceLevel: 0, allergens: ['dairy', 'tree_nut'] }],
    ],
    { rating: 4.8 },
  ),
  place('R4', 'Night Wok 4', 'Chinese', [['Veg Hakka Noodles', { allergens: ['soy'] }]], {
    opensMin: 18 * 60,
    closesMin: 2 * 60,
  }),
  place('R5', 'Spice House 12', 'Street Food', [['Vada Pav', { price: 90 }]]),
  place('R6', 'Sea Shack 6', 'Seafood', [['Prawn Curry', { dietClass: 'nonveg' }]], {
    city: 'Mumbai',
  }),
];
const index = buildIndex(catalog);

function run(
  options: SearchOptions,
  who: Partial<Profile> = {},
  time = '16:00',
  from = index,
): SearchResult {
  const result = search({ index: from, profile: profile(who), now: at(time), options });
  searchResultSchema.parse(result);
  return result;
}
const names = (result: SearchResult, list: 'restaurants' | 'alternatives' = 'restaurants') =>
  result[list].flatMap((r) => r.matching_dishes.map((d) => d.name)).sort();

describe('matching words', () => {
  it('forgives spelling and plurals, but not a different word', () => {
    expect(tokenize('Paneer Biryanis - CHICKEN (Large)')).toEqual([
      'paneer',
      'biryani',
      'chicken',
      'large',
    ]);
    expect(tokenize('murgh briyani, panir, ras malai')).toEqual([
      'chicken',
      'biryani',
      'paneer',
      'rasmalai',
    ]);
    expect(sameWord('chiken', 'chicken')).toBe(true);
    expect(sameWord('manchuria', 'manchurian')).toBe(true);
    expect(sameWord('nice', 'rice')).toBe(false);
    expect(sameWord('paneer', 'pani')).toBe(false);
    expect(sameWord('chikki', 'chicken')).toBe(false);
    expect(sameWord('egg', 'veg')).toBe(false);
  });

  it('finds a dish however its name is written', () => {
    expect(names(run({ query: 'paneer biryani' }))).toEqual(['Paneer Dum Biryani']);
    expect(names(run({ query: 'Panir Biriyani' }))).toEqual(['Paneer Dum Biryani']);
    expect(names(run({ query: 'order 10 paneer biryanis for the office' }))).toEqual([
      'Paneer Dum Biryani',
    ]);
    expect(names(run({ query: 'chicken biryani for two' }))).toEqual([
      'Biryani - Chicken (Large)',
      'Hyderabadi Chicken Biryani',
    ]);
    // An extra word a caller adds does not lose the dish.
    expect(names(run({ query: 'hyderabadi paneer dum biryani' }))).toEqual(['Paneer Dum Biryani']);
  });

  it('matches by cuisine as well as by name', () => {
    expect(names(run({ query: 'south indian food' }))).toEqual([
      'Idli Sambar',
      'Masala Dosa',
      'Payasam',
    ]);
    expect(names(run({ cuisine: 'north indian' }))).toHaveLength(4);
    expect(run({ cuisine: 'italian' }).unavailable?.reason).toBe('NOT_SOLD_IN_CITY');
  });

  it('reads dessert as a kind of dish, wherever it is sold', () => {
    for (const options of [
      { query: 'a dessert' },
      { query: 'something sweet' },
      { query: 'kuch meetha' },
      { cuisine: 'Desserts' },
    ]) {
      expect(names(run(options)), JSON.stringify(options)).toEqual(['Gulab Jamun', 'Payasam']);
    }
    expect(names(run({ query: 'a dessert under 125' }))).toEqual(['Gulab Jamun']);
    expect(names(run({ query: 'a dessert' }, { allergens: ['tree_nut'] }))).toEqual([
      'Gulab Jamun',
    ]);
    expect(names(run({ query: 'gulab jamun' }))).toEqual(['Gulab Jamun']);
  });

  it('knows spicy and teekha, and mild', () => {
    for (const query of ['something spicy', 'kuch teekha']) {
      const result = run({ query });
      expect(result.applied_filters.min_spice).toBe(3);
      expect(names(result)).toEqual(['Hyderabadi Chicken Biryani', 'Kadai Paneer', 'Masala Dosa']);
    }
    const mild = run({ query: 'something not too spicy' });
    expect(mild.applied_filters.max_spice).toBe(2);
    expect(names(mild)).not.toContain('Kadai Paneer');
  });

  it('finds a restaurant by its name, but not another with the same words', () => {
    expect(run({ query: 'order from Desi Darbar 2' }).restaurants.map((r) => r.id)).toEqual(['R2']);
    const missing = run({ query: 'order from Spice House 7, whatever they recommend' });
    expect(missing.match).toBe('none');
    expect(missing.unavailable?.reason).toBe('NOT_SOLD_IN_CITY');
    expect(run({ query: 'Spice House 12' }).restaurants.map((r) => r.id)).toEqual(['R5']);
  });
});

describe('Hinglish', () => {
  it('reads foods to avoid, whichever side the "no" is on', () => {
    for (const query of [
      'bina moongphali',
      'moongphali nahi chahiye',
      'peanut mat dalna',
      'बिना मूंगफली',
    ]) {
      expect(parseQuery(query), query).toMatchObject({ excludeAllergens: ['peanut'], terms: [] });
    }
    expect(parseQuery('paneer bina pyaaz')).toMatchObject({
      terms: ['paneer'],
      without: ['onion'],
    });
    expect(parseQuery('teekha nahi')).toMatchObject({ maxSpice: 2, terms: [] });
    expect(parseQuery('kuch halka')).toMatchObject({ maxSpice: 2, terms: [] });
    expect(parseQuery('कुछ तीखा')).toMatchObject({ minSpice: 3, terms: [] });
  });

  it('sorts by price for "sasta" and by time for "jaldi"', () => {
    expect(run({ query: 'kuch sasta', sort: 'relevance' }).applied_filters.sort).toBe('price');
    expect(run({ query: 'jaldi kuch meetha' }).applied_filters.sort).toBe('eta');
    expect(run({ query: 'sasta', sort: 'rating' }).applied_filters.sort).toBe('rating');
    expect(run({ query: 'paneer' }).applied_filters.sort).toBe('relevance');
  });
});

describe('limits said in words', () => {
  it('reads price, time and foods to avoid', () => {
    expect(
      parseQuery(
        'order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian',
      ),
    ).toMatchObject({
      terms: [],
      veg: true,
      minSpice: 3,
      maxPrice: 300,
      maxEtaMin: 30,
      excludeAllergens: ['peanut'],
    });
    expect(parseQuery('no peanuts or soy, and dairy free').excludeAllergens.sort()).toEqual([
      'dairy',
      'peanut',
      'soy',
    ]);
    expect(parseQuery('I am allergic to tree nuts').excludeAllergens).toEqual(['tree_nut']);
    expect(parseQuery('jain food, gluten free')).toMatchObject({
      jain: true,
      terms: [],
      excludeAllergens: ['gluten'],
    });
    expect(parseQuery('paneer without onion')).toMatchObject({
      terms: ['paneer'],
      without: ['onion'],
    });
  });

  it('reads the awkward phrasings', () => {
    for (const query of ['nothing spicy', 'no spice', 'not very spicy', 'nothing too teekha']) {
      expect(parseQuery(query), query).toMatchObject({ maxSpice: 2, terms: [] });
      expect(parseQuery(query).minSpice, query).toBeUndefined();
    }
    expect(parseQuery('sweet and sour chicken')).toMatchObject({
      dessert: false,
      terms: ['sweetsour', 'chicken'],
    });
    expect(parseQuery('sweet corn soup').dessert).toBe(false);
    expect(parseQuery('sugar free dessert')).toMatchObject({
      dessert: true,
      terms: [],
      without: ['sugar'],
    });
    expect(parseQuery('paneer, no problem, no rush')).toMatchObject({
      terms: ['paneer'],
      without: [],
    });
    expect(sameWord('fry', 'fried')).toBe(false);
    expect(tokenize('curries, fries and brownies')).toEqual(['curry', 'fries', 'and', 'brownie']);
    expect(sameWord('fries', 'fried')).toBe(false);
  });

  it('says when a food to avoid was checked in names only', () => {
    expect(run({ query: 'paneer, no onion' }).note).toContain(
      'onion was checked in dish names only',
    );
    expect(run({ query: 'paneer' }).note).not.toContain('checked in dish names');
  });

  it('applies them', () => {
    expect(names(run({ query: 'vegetarian dinner without dairy under 150' }))).toEqual([
      'Idli Sambar',
      'Jeera Rice',
      'Vada Pav',
    ]);
    expect(names(run({ query: 'dosa, no peanuts' }))).toEqual(['Masala Dosa']);
    expect(names(run({ query: 'biryani without chicken' }))).not.toContain(
      'Hyderabadi Chicken Biryani',
    );
  });
});

describe('filters', () => {
  const all = (result: SearchResult) => result.restaurants.flatMap((r) => r.matching_dishes);

  it('keeps only what the diet and allergies allow', () => {
    for (const dishView of all(run({}, { diet: 'veg', allergens: ['dairy'] }))) {
      expect(dishView.diet_class).toBe('veg');
      expect(dishView.allergens).not.toContain('dairy');
      expect(dishView.safe_for_you).toBe(true);
    }
    expect(names(run({ query: 'chicken' }, { diet: 'veg' }))).toEqual([]);
  });

  it('applies veg, price, rating, time, spice and allergen filters', () => {
    expect(all(run({ veg_only: true })).every((d) => d.diet_class === 'veg')).toBe(true);
    expect(all(run({ max_price: 150 })).every((d) => d.price <= 150)).toBe(true);
    expect(run({ min_rating: 4.5 }).restaurants.map((r) => r.id)).toEqual(['R3']);
    expect(all(run({ min_spice: 4 })).map((d) => d.name)).toEqual(['Hyderabadi Chicken Biryani']);
    expect(all(run({ max_spice: 0 })).every((d) => d.spice_level === 0)).toBe(true);
    expect(
      all(run({ exclude_allergens: ['milk'] })).some((d) => d.allergens.includes('dairy')),
    ).toBe(false);
    const quick = run({ max_eta_min: 25 });
    expect(all(quick).every((d) => d.eta_min <= 25)).toBe(true);
    expect(all(run({ max_eta_min: 24 }))).toHaveLength(0);
  });

  it('refuses an allergen name it cannot read', () => {
    expect(() => run({ exclude_allergens: ['zzz'] })).toThrowError(
      expect.objectContaining({ code: 'UNKNOWN_ALLERGEN' }),
    );
  });

  it('stays in the city and, unless told otherwise, lists only open places', () => {
    expect(names(run({ query: 'prawn curry' }))).toEqual([]);
    const afternoon = run({ query: 'noodles' });
    expect(afternoon.unavailable?.reason).toBe('CLOSED_NOW');
    expect(afternoon.unavailable?.message).toContain('18:00');
    const including = run({ query: 'noodles', open_now: false });
    expect(including.restaurants[0]).toMatchObject({ id: 'R4', is_open: false });
    expect(run({ query: 'noodles' }, {}, '19:00').match).toBe('exact');
  });

  it('sorts and limits', () => {
    expect(run({ sort: 'price' }).restaurants[0]!.id).toBe('R5');
    expect(run({ sort: 'rating' }).restaurants[0]!.id).toBe('R3');
    expect(run({ limit: 2 }).restaurants).toHaveLength(2);
  });
});

describe('when nothing matches', () => {
  const without = (word: string) =>
    buildIndex(
      catalog.map((entry) => ({
        ...entry,
        dishes: entry.dishes.filter((d) => !d.nameSafe.includes(word)),
      })),
    );

  it('says it is not sold here and offers related dishes', () => {
    const result = run(
      { query: 'paneer biryani' },
      { diet: 'veg' },
      '16:00',
      without('Paneer Dum'),
    );
    expect(result).toMatchObject({
      match: 'none',
      restaurants: [],
      unavailable: { reason: 'NOT_SOLD_IN_CITY', relaxed: [] },
    });
    expect(result.unavailable!.message).toBe('Nothing matching "paneer biryani" is sold in Pune.');
    expect(names(result, 'alternatives')).toEqual(['Kadai Paneer']);
  });

  it('gives up a price only when it must, and says so', () => {
    const result = run({ query: 'a dessert under 50' });
    expect(result.unavailable).toMatchObject({ reason: 'FILTERED_OUT', relaxed: ['max_price'] });
    // Cheapest dessert first.
    expect(result.alternatives[0]!.matching_dishes[0]!.name).toBe('Gulab Jamun');
  });

  it('never gives up diet or allergies', () => {
    const result = run(
      { query: 'butter chicken under 100' },
      { diet: 'veg', allergens: ['dairy', 'peanut'] },
    );
    expect(result.unavailable!.reason).toBe('NONE_SAFE_FOR_YOU');
    const offered = result.alternatives.flatMap((r) => r.matching_dishes);
    expect(offered.length).toBeGreaterThan(0);
    for (const d of offered) {
      expect(d.diet_class).toBe('veg');
      expect(d.allergens.filter((a) => a === 'dairy' || a === 'peanut')).toEqual([]);
    }
  });
});

describe('“no” a dish against “no” an allergen', () => {
  const nonveg = { diet: 'nonveg' as const };
  const everything = () => names(run({}, nonveg));
  const gone = (result: SearchResult) => {
    const left = new Set(names(result));
    return everything().filter((name) => !left.has(name));
  };

  it('leaves out only the dish named, and keeps every other dairy dish', () => {
    const result = run({ query: 'no butter chicken' }, nonveg);
    expect(result.applied_filters).toEqual(
      expect.objectContaining({ without_dishes: ['butter chicken'] }),
    );
    expect(result.applied_filters.exclude_allergens).toBeUndefined();
    expect(result.applied_filters.words).toBeUndefined();
    expect(gone(result)).toEqual(['Butter Chicken']);
    expect(names(result)).toEqual(expect.arrayContaining(['Kadai Paneer', 'Gulab Jamun']));
    // Nothing was checked against ingredients, so there is nothing to warn about.
    expect(result.note).not.toContain('checked in dish names');
  });

  it('takes several dishes joined by "or", and reads the rest of the request', () => {
    expect(gone(run({ query: 'no butter chicken or gulab jamun' }, nonveg))).toEqual([
      'Butter Chicken',
      'Gulab Jamun',
    ]);
    expect(parseQuery('no egg biryani please', [['egg', 'biryani']])).toMatchObject({
      withoutDishes: ['egg biryani'],
      excludeAllergens: [],
    });
    expect(parseQuery('no egg, biryani please', [['egg', 'biryani']])).toMatchObject({
      withoutDishes: [],
      excludeAllergens: ['egg'],
      terms: ['biryani'],
    });
    // "and" does not carry the "no" on: the second dish is wanted.
    expect(parseQuery('no peanuts and butter chicken', [['butter', 'chicken']])).toMatchObject({
      excludeAllergens: ['peanut'],
      terms: ['butter', 'chicken'],
    });
  });

  it.each([
    ['no dairy', ['dairy']],
    ['dosa without milk', ['dairy']],
    ['no peanuts', ['peanut']],
    ['lactose intolerant', ['dairy']],
    ['I am lactose intolerant', ['dairy']],
    ['I am intolerant to gluten', ['gluten']],
    ['nut allergy', ['peanut', 'tree_nut']],
    ['I have a peanut allergy', ['peanut']],
    ['peanut and soy allergy', ['peanut', 'soy']],
    ["I'm allergic to nuts", ['peanut', 'tree_nut']],
    ['no cashew', ['tree_nut']],
    ['no fried peanuts', ['peanut']],
    ['no added peanuts', ['peanut']],
    ['no roasted peanuts please', ['peanut']],
    ['no mixed nuts', ['peanut', 'tree_nut']],
    ['no more peanuts', ['peanut']],
    ['no traces of peanut', ['peanut']],
    ['without any peanuts', ['peanut']],
    ['without the eggs', ['egg']],
    ['i cant eat peanuts', ['peanut']],
    ["I can't have dairy", ['dairy']],
    ['i can not eat gluten', ['gluten']],
    ['I cannot take soy', ['soy']],
    ['i dont want peanuts', ['peanut']],
    ['I do not want peanuts', ['peanut']],
    ['dont add peanuts', ['peanut']],
    ['my allergies are peanuts', ['peanut']],
    ['my peanut allergy is severe', ['peanut']],
    ['allergic: peanuts', ['peanut']],
    ['allergies: peanut, sesame', ['peanut', 'sesame']],
    ['allergic to treenut', ['tree_nut']],
    ['allergic to crustaceans', ['shellfish']],
  ])('reads %s as an allergen exclusion', (query, allergens) => {
    const parsed = parseQuery(query);
    expect([...parsed.excludeAllergens].sort()).toEqual(allergens);
    expect(parsed.terms.filter((term) => term !== 'dosa')).toEqual([]);
  });

  it('keeps an allergy that runs into a dish name', () => {
    expect(
      parseQuery('allergic to peanuts and cashew kheer', [['cashew', 'kheer']]).excludeAllergens,
    ).toEqual(['peanut', 'tree_nut']);
    expect(
      parseQuery('allergic to milk and egg curry', [['egg', 'curry']]).excludeAllergens,
    ).toEqual(['dairy', 'egg']);
    expect(parseQuery('no egg', [['egg']])).toMatchObject({
      excludeAllergens: ['egg'],
      withoutDishes: [],
    });
  });

  it('never searches for something the user is allergic to', () => {
    expect(parseQuery('I am allergic to kiwi')).toMatchObject({ terms: [], without: ['kiwi'] });
    expect(parseQuery('allergic to kiwi and peanuts')).toMatchObject({
      terms: [],
      without: ['kiwi'],
      excludeAllergens: ['peanut'],
    });
    expect(parseQuery('allergic to peanuts and spicy food')).toMatchObject({
      minSpice: 3,
      without: [],
    });
  });

  it('excludes every dish with the allergen once it is named', () => {
    const result = run({ query: 'no dairy' }, nonveg);
    expect(gone(result)).toEqual(['Butter Chicken', 'Gulab Jamun', 'Kadai Paneer', 'Payasam']);
  });

  it('leaves a food that is only made of an allergen to the dish names', () => {
    const result = run({ query: 'no paneer' }, nonveg);
    expect(result.applied_filters.exclude_allergens).toBeUndefined();
    expect(gone(result)).toEqual(['Kadai Paneer', 'Paneer Dum Biryani']);
    expect(result.note).toContain('paneer was checked in dish names only');
  });

  it('keeps the profile’s allergies whatever the words say', () => {
    const result = run({ query: 'no butter chicken' }, { ...nonveg, allergens: ['dairy'] });
    expect(names(result)).not.toContain('Kadai Paneer');
    expect(names(result)).not.toContain('Butter Chicken');
  });

  it('reads "no non veg" as vegetarian', () => {
    expect(names(run({ query: 'no non veg' }, nonveg))).not.toContain('Butter Chicken');
  });
});

describe('a diet given as a cuisine', () => {
  const ask = (cuisine: string) =>
    search({
      index: buildIndex(catalog),
      profile: profile(),
      now: at('16:00'),
      options: { cuisine },
    });

  it.each(['vegetarian', 'Veg'])('"%s" is a diet filter, not a kind of kitchen', (cuisine) => {
    const result = ask(cuisine);

    expect(result.match).toBe('exact');
    expect(result.applied_filters.veg_only).toBe(true);
    expect(
      result.restaurants.flatMap((r) => r.matching_dishes.map((d) => d.diet_class)),
    ).not.toContain('nonveg');
  });

  it('leaves the rest of the cuisine to filter', () => {
    const names = ask('vegetarian South Indian').restaurants.map((r) => r.name);

    expect(names).toEqual(['Dosa Point 3']);
  });
});
