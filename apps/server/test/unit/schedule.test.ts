/** The two clocks of an order: a real-time cancel window, then simulated cooking and travel. */
import { describe, expect, it } from 'vitest';
import { cancellableUntil, dueSteps, minutesLeft } from '../../src/sim/schedule.js';

const placedAt = new Date('2026-12-21T10:00:00Z');
const after = (seconds: number) => new Date(placedAt.getTime() + seconds * 1000);
const order = {
  status: 'PLACED' as const,
  placedAt,
  etaBreakdown: { prep_min: 20, travel_min: 15 },
};
const timing = { speed: 10, cancelWindowS: 120 };
const reached = (seconds: number, speed = 10) =>
  dueSteps(order, after(seconds), { ...timing, speed }).map((s) => s.to);

describe('order schedule', () => {
  it('holds PLACED then ACCEPTED for the whole window', () => {
    expect(reached(29)).toEqual([]);
    expect(reached(30)).toEqual(['ACCEPTED']);
    expect(reached(119)).toEqual(['ACCEPTED']);
    expect(reached(120)).toEqual(['ACCEPTED', 'PREPARING']);
    expect(cancellableUntil(placedAt, timing)).toEqual(after(120));
  });

  it('does not scale the window with the simulation speed', () => {
    for (const speed of [1, 10, 100_000]) {
      expect(reached(119, speed)).toEqual(['ACCEPTED']);
    }
  });

  it('runs cooking and travel at the simulation speed, delivering in 5 to 8 real minutes', () => {
    // 20 min of cooking is 120 s at speed 10, 15 min of travel 90 s.
    expect(reached(239)).not.toContain('OUT_FOR_DELIVERY');
    expect(reached(240)).toContain('OUT_FOR_DELIVERY');
    expect(reached(329)).not.toContain('DELIVERED');
    expect(reached(330)).toContain('DELIVERED');
    expect(330).toBeGreaterThanOrEqual(5 * 60);
    expect(330).toBeLessThanOrEqual(8 * 60);
  });

  it('counts down only after the window', () => {
    expect(minutesLeft(order, after(0), timing)).toBe(35);
    expect(minutesLeft(order, after(120), timing)).toBe(35);
    expect(minutesLeft({ ...order, status: 'PREPARING' as never }, after(180), timing)).toBe(25);
    expect(minutesLeft({ ...order, status: 'DELIVERED' as never }, after(400), timing)).toBe(0);
    expect(minutesLeft({ ...order, status: 'CANCELLED' as never }, after(60), timing)).toBeNull();
  });
});
