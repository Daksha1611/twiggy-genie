import { ALLERGENS } from '@twiggy/shared';
import { describe, expect, it } from 'vitest';
import { allergenReason } from '../../src/domain/policy/allergens.js';
import { ALLERGEN_SYNONYMS, canonicalizeAllergens } from '../../src/domain/policy/synonyms.js';
import { dish } from './fixtures.js';

describe.each(ALLERGENS)('%s synonyms', (allergen) => {
  it('blocks the dish for every word a user might use', () => {
    const contains = dish({ allergens: [allergen] });
    for (const word of ALLERGEN_SYNONYMS[allergen]) {
      for (const typed of [word, word.toUpperCase(), ` ${word}s `]) {
        const user = canonicalizeAllergens([typed]).allergens;
        expect(allergenReason(user, contains), typed).toBe('ALLERGEN_CONFLICT');
      }
    }
  });

  it('does not block a dish without it', () => {
    expect(allergenReason([allergen], dish())).toBeNull();
  });
});

describe('the words PLAN.md section 6.2 lists', () => {
  const PLANNED = {
    peanut: 'peanut, peanuts, groundnut, moongphali, mungfali, peanut oil, satay',
    tree_nut: 'cashew, kaju, almond, badam, pista, pistachio, walnut, akhrot, hazelnut',
    dairy:
      'milk, dairy, lactose, paneer, ghee, butter, makhan, cream, malai, curd, dahi, cheese, khoya, mawa, raita, lassi',
    gluten: 'gluten, wheat, maida, atta, semolina, sooji, rava, barley, bread, naan, roti',
    soy: 'soy, soya, tofu, soy sauce',
    egg: 'egg, anda, mayo, mayonnaise',
    shellfish: 'prawn, shrimp, crab, lobster, jhinga',
    fish: 'fish, machli, anchovy, tuna',
    sesame: 'sesame, til, tahini',
    mustard: 'mustard, sarson, rai, kasundi',
  } as const;

  it.each(ALLERGENS)('%s', (allergen) => {
    for (const word of PLANNED[allergen].split(', ')) {
      expect(canonicalizeAllergens([word]).allergens, word).toContain(allergen);
    }
  });
});

describe('words that could mean two things', () => {
  it('blocks both tree nuts and peanuts for "nuts"', () => {
    for (const typed of ['nuts', 'Nut']) {
      expect(canonicalizeAllergens([typed]).allergens).toEqual(['peanut', 'tree_nut']);
    }
  });
});

describe('unknown allergens', () => {
  const unknown = dish({ allergensUnknown: true });

  it('is unsafe for anyone with an allergy', () => {
    for (const allergen of ALLERGENS) {
      expect(allergenReason([allergen], unknown)).toBe('ALLERGEN_INFO_MISSING');
    }
  });

  it('is fine for someone with none', () => {
    expect(allergenReason([], unknown)).toBeNull();
  });

  it('still reports a known match first', () => {
    const both = dish({ allergens: ['dairy'], allergensUnknown: true });
    expect(allergenReason(['dairy'], both)).toBe('ALLERGEN_CONFLICT');
  });
});
