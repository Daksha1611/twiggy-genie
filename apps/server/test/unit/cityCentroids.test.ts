import { CITIES } from '@twiggy/shared';
import { describe, expect, it } from 'vitest';
import { loadDataset } from '../../src/seed/adapter.js';
import { CITY_CENTROIDS, resolveCity } from '../../src/seed/cityCentroids.js';

describe('cities', () => {
  it('resolves names whatever the case, and old spellings', () => {
    expect(resolveCity(' bengaluru ')).toBe('Bengaluru');
    expect(resolveCity('BANGALORE')).toBe('Bengaluru');
    expect(resolveCity('New  Delhi')).toBe('Delhi');
    expect(resolveCity('Bombay')).toBe('Mumbai');
    expect(resolveCity('Madras')).toBe('Chennai');
    expect(resolveCity('Jaipur')).toBeNull();
  });

  it('places each centroid at the mean of the restaurants in the data', async () => {
    const { restaurants } = await loadDataset();
    for (const city of CITIES) {
      const local = restaurants.filter((r) => r.city === city);
      const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
      expect(CITY_CENTROIDS[city].lat).toBeCloseTo(mean(local.map((r) => r.lat)), 3);
      expect(CITY_CENTROIDS[city].lng).toBeCloseTo(mean(local.map((r) => r.lng)), 3);
    }
  });
});
