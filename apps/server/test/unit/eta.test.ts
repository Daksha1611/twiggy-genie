import { describe, expect, it } from 'vitest';
import {
  CITY_SPEED_KMH,
  estimateEta,
  haversineKm,
  medianPrepMinutes,
  peakFactor,
  travelMinutes,
} from '../../src/domain/eta.js';
import { at, PUNE } from './fixtures.js';

describe('ETA', () => {
  it('measures distance on the globe', () => {
    expect(haversineKm(PUNE, PUNE)).toBe(0);
    expect(haversineKm({ lat: 0, lng: 0 }, { lat: 1, lng: 0 })).toBeCloseTo(111.19, 1);
  });

  it.each([
    ['11:59', 1],
    ['12:00', 1.3],
    ['13:59', 1.3],
    ['14:00', 1],
    ['18:59', 1],
    ['19:00', 1.3],
    ['21:59', 1.3],
    ['22:00', 1],
  ])('peak factor at %s is %s', (time, factor) => {
    expect(peakFactor(at(time))).toBe(factor);
  });

  it('adds the handoff buffer and rounds driving time up', () => {
    expect(travelMinutes(0, 'Pune', at('16:00'))).toBe(5);
    expect(travelMinutes(11, 'Pune', at('16:00'))).toBe(35);
    expect(travelMinutes(11, 'Pune', at('13:00'))).toBe(44);
    expect(travelMinutes(11.1, 'Pune', at('16:00'))).toBe(36);
  });

  it('knows a speed for every city and no others', () => {
    expect(Object.keys(CITY_SPEED_KMH)).toHaveLength(6);
    expect(travelMinutes(9, 'Mumbai', at('16:00'))).toBe(35);
    expect(() => travelMinutes(1, 'Jaipur', at('16:00'))).toThrow(/Jaipur/);
  });

  it('adds preparation to travel and explains itself', () => {
    const eta = estimateEta({ from: PUNE, to: PUNE, city: 'Pune', prepMin: 18, now: at('20:00') });
    expect(eta).toEqual({
      etaMin: 23,
      distanceKm: 0,
      breakdown: { prep_min: 18, travel_min: 5, distance_km: 0, peak_factor: 1.3 },
    });
  });

  it('takes the median preparation time', () => {
    expect(medianPrepMinutes([30, 10, 20])).toBe(20);
    expect(medianPrepMinutes([10, 15])).toBe(13);
    expect(medianPrepMinutes([])).toBe(0);
  });
});
