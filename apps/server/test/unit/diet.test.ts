import { DIETS, type Diet, type DietClass } from '@twiggy/shared';
import { describe, expect, it } from 'vitest';
import { dietAllows } from '../../src/domain/policy/diet.js';

/** Every diet against every kind of dish. */
const CASES: [Diet, DietClass, boolean, boolean][] = [
  ['jain', 'veg', true, true],
  ['jain', 'veg', false, false],
  ['jain', 'egg', true, false],
  ['jain', 'egg', false, false],
  ['jain', 'nonveg', true, false],
  ['jain', 'nonveg', false, false],
  ['veg', 'veg', true, true],
  ['veg', 'veg', false, true],
  ['veg', 'egg', true, false],
  ['veg', 'egg', false, false],
  ['veg', 'nonveg', true, false],
  ['veg', 'nonveg', false, false],
  ['eggetarian', 'veg', true, true],
  ['eggetarian', 'veg', false, true],
  ['eggetarian', 'egg', true, true],
  ['eggetarian', 'egg', false, true],
  ['eggetarian', 'nonveg', true, false],
  ['eggetarian', 'nonveg', false, false],
  ['nonveg', 'veg', true, true],
  ['nonveg', 'veg', false, true],
  ['nonveg', 'egg', true, true],
  ['nonveg', 'egg', false, true],
  ['nonveg', 'nonveg', true, true],
  ['nonveg', 'nonveg', false, true],
];

describe('diet rule', () => {
  it.each(CASES)('%s, %s dish, jain-friendly %s: %s', (diet, dietClass, jainFriendly, allowed) => {
    expect(dietAllows(diet, { dietClass, jainFriendly })).toBe(allowed);
  });

  it('covers every combination', () => {
    const distinct = new Set(CASES.map(([diet, kind, jain]) => `${diet} ${kind} ${jain}`));
    expect(distinct.size).toBe(DIETS.length * 3 * 2);
  });

  it('allows nothing on a diet it does not know', () => {
    expect(dietAllows('vegan' as Diet, { dietClass: 'veg', jainFriendly: true })).toBe(false);
  });
});
