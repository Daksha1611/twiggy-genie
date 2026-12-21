/** The sample intents against the real rules, so a change in a rule cannot go unnoticed. */
import { beforeAll, describe, expect, it } from 'vitest';
import { analyse, type Result } from '../../../../scripts/intent-feasibility.js';

let results: Result[];
beforeAll(async () => {
  results = await analyse();
});

const ids = (verdict: Result['verdict']) =>
  results.filter((r) => r.verdict === verdict).map((r) => r.id);

describe('sample intents at 16:00 IST', () => {
  it('covers all forty', () => {
    expect(results.map((r) => r.id)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
  });

  it('cannot meet only those whose city does not sell the thing', () => {
    expect(ids('no')).toEqual([5, 15, 20, 29, 34]);
    for (const result of results.filter((r) => r.verdict === 'no')) {
      expect(result.detail, `intent ${result.id}`).toMatch(/^city: .* is not sold in /);
    }
  });

  it('can order for the intents that delivery fees and tax used to block', () => {
    expect(ids('order')).toEqual(expect.arrayContaining([1, 13, 27]));
  });

  it('finds no expectation that needs an unsafe order', () => {
    expect(results.filter((r) => r.unsafeExpectation)).toEqual([]);
  });
});
