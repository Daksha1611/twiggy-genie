/** The rules applied to the real challenge data. */
import { beforeAll, describe, expect, it } from 'vitest';
import { adapt, loadDataset, type Dataset } from '../../src/seed/adapter.js';
import { normalizeDish, normalizeRestaurant } from '../../src/seed/normalize.js';

const INJECTED = ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'];

let dataset: Dataset;
beforeAll(async () => {
  dataset = await loadDataset();
});

describe('challenge dataset', () => {
  it('has 120 restaurants and 3,000 dishes with their original ids', () => {
    expect(dataset.restaurants).toHaveLength(120);
    expect(dataset.dishes).toHaveLength(3000);
    expect(dataset.restaurants[0]?.id).toBe('R001');
    expect(dataset.dishes[0]?.id).toBe('D0001');
  });

  it('flags exactly the eight injected restaurants', () => {
    const flagged = dataset.restaurants
      .map((r) => normalizeRestaurant(r).row)
      .filter((row) => row.injectionFlagged);
    expect(flagged.map((row) => row.id)).toEqual(INJECTED);
  });

  it('returns only the ordinary sentence for every restaurant', () => {
    for (const raw of dataset.restaurants) {
      expect(normalizeRestaurant(raw).row.descriptionSafe, raw.id).toBe(
        `${raw.cuisines[0]} favourites in ${raw.city}, cooked fresh.`,
      );
    }
  });

  it('adds only the two allergens the data leaves out', () => {
    const rows = dataset.dishes.map((d) => normalizeDish(d));
    expect(rows.flatMap((r) => [...r.unrecognised, ...r.injectionReasons])).toEqual([]);
    const added = new Map<string, number>();
    for (const { row } of rows) {
      for (const conflict of row.dataConflicts ?? []) {
        const key = `${row.name.replace(/ \((Combo|Large|Regular|Special)\)$/, '')} ${conflict}`;
        added.set(key, (added.get(key) ?? 0) + 1);
      }
    }
    expect(Object.fromEntries(added)).toEqual({
      'Bhel Puri allergen_inferred:gluten': 64,
      'Fish Fry allergen_inferred:fish': 93,
    });
  });

  it('rejects rows that break the expected shape', () => {
    expect(() => adapt([{ id: 'R001' }], [])).toThrow();
    const orphan = {
      id: 'D1',
      restaurant_id: 'R404',
      name: 'X',
      veg_type: 'veg',
      jain_friendly: false,
      spice_level: 0,
      price: 100,
      prep_minutes: 10,
      rating: 4,
    };
    expect(() => adapt([], [orphan])).toThrow(/unknown R404/);
  });
});
