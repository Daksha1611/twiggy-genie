import { ALLERGENS } from '@twiggy/shared';
import { describe, expect, it } from 'vitest';
import { inferAllergens } from '../../src/domain/policy/keywords.js';
import {
  ALLERGEN_SYNONYMS,
  canonicalizeAllergen,
  canonicalizeAllergens,
} from '../../src/domain/policy/synonyms.js';

describe('allergen synonyms', () => {
  it.each(ALLERGENS)('maps every %s word, and the id itself, to that id', (id) => {
    for (const term of [id, ...ALLERGEN_SYNONYMS[id]]) {
      expect(canonicalizeAllergen(term), term).toContain(id);
    }
  });

  it('ignores case, spacing, underscores and plurals', () => {
    expect(canonicalizeAllergen('  Cashews ')).toEqual(['tree_nut']);
    expect(canonicalizeAllergen('GROUNDNUTS')).toEqual(['peanut']);
    expect(canonicalizeAllergen('Tree-Nuts')).toEqual(['tree_nut']);
    expect(canonicalizeAllergen('soy_sauce')).toEqual(['soy']);
    expect(canonicalizeAllergen('anchovies')).toEqual(['fish']);
    expect(canonicalizeAllergen('tomatoes')).toEqual([]);
  });

  it('blocks both kinds when someone only says nuts', () => {
    expect(canonicalizeAllergen('nuts')).toEqual(['peanut', 'tree_nut']);
    expect(canonicalizeAllergen('nut')).toEqual(['peanut', 'tree_nut']);
  });

  it('keeps fish and shellfish apart', () => {
    expect(canonicalizeAllergen('shellfish')).toEqual(['shellfish']);
    expect(canonicalizeAllergen('fish')).toEqual(['fish']);
  });

  it('dedupes, orders and reports what it cannot read', () => {
    expect(canonicalizeAllergens(['ghee', 'kaju', 'paneer', 'lupin', ' '])).toEqual({
      allergens: ['tree_nut', 'dairy'],
      unrecognised: ['lupin'],
    });
  });
});

describe('inferring allergens from dish text', () => {
  it('reads synonyms in a name', () => {
    expect(inferAllergens('Fish Fry')).toEqual(['fish']);
    expect(inferAllergens('Kaju Paneer Naan')).toEqual(['tree_nut', 'dairy', 'gluten']);
    expect(inferAllergens('Dry Fruit and Nuts Bowl')).toEqual(['peanut', 'tree_nut']);
    expect(inferAllergens('Sarson ka Saag with Til')).toEqual(['sesame', 'mustard']);
  });

  it('matches whole words only', () => {
    expect(inferAllergens('Eggless Eggplant Coconut Biryani Shami Kebab')).toEqual([]);
  });
});
