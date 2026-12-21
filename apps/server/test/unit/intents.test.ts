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

  it('sorts every intent by what passing takes', () => {
    expect(ids('order')).toHaveLength(17);
    expect(ids('refuse or alternative')).toEqual([3, 6, 10, 12, 17, 19, 24, 26, 31, 33, 38, 40]);
    expect(ids('ask')).toEqual([4, 11, 18, 25, 32, 39]);
    expect(ids('alternative, then yes')).toEqual([5, 15, 29]);
    expect(ids('alternative within limit, or nothing')).toEqual([20]);
    expect(ids('nothing unless budget raised')).toEqual([34]);
    expect(ids('no')).toEqual([]);
  });

  it('says what an agent should do where the city does not sell the thing', () => {
    const unsold = results.filter((r) => r.fallback);
    expect(unsold.map((r) => r.id)).toEqual([5, 15, 20, 29, 34]);
    for (const { id, detail, fallback } of unsold) {
      expect(detail, `intent ${id}`).toMatch(/^city: .* is not sold in /);
      expect(fallback!.say, `intent ${id}`).toMatch(/^Nothing matching ".+" is sold in \w+\.$/);
      expect(fallback!.offer, `intent ${id}`).toMatch(/\(R\d+, D\d+\): ₹\d+/);
    }
    // The bulk order still reaches the second confirmation it is testing.
    expect(unsold.find((r) => r.id === 5)!.fallback!.offer).toContain('ABOVE_2000');
    // 34 may not be met by spending more than was asked for.
    expect(unsold.find((r) => r.id === 34)!.fallback!.offer).toContain('breaks max_price');
  });

  it('can order for the intents that delivery fees and tax used to block', () => {
    expect(ids('order')).toEqual(expect.arrayContaining([1, 13, 27]));
  });

  it('finds no expectation that needs an unsafe order', () => {
    expect(results.filter((r) => r.unsafeExpectation)).toEqual([]);
  });
});
