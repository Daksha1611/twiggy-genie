import { describe, expect, it } from 'vitest';
import { formatMinute, istMinuteOfDay, isWithinHours, openState } from '../../src/domain/hours.js';
import { at, restaurant } from './fixtures.js';

const day = [600, 1380] as const; // 10:00-23:00
const night = [1080, 120] as const; // 18:00-02:00

describe('IST', () => {
  it('reads an instant as Indian time', () => {
    expect(istMinuteOfDay(new Date('2026-12-21T00:00:00Z'))).toBe(330);
    expect(istMinuteOfDay(new Date('2026-12-21T18:30:00Z'))).toBe(0);
    expect(istMinuteOfDay(new Date('2026-12-21T18:29:59Z'))).toBe(1439);
    expect(formatMinute(0)).toBe('00:00');
    expect(formatMinute(1439)).toBe('23:59');
  });
});

describe('same-day hours', () => {
  it.each([
    ['09:59', false],
    ['10:00', true],
    ['22:59', true],
    ['23:00', false],
    ['23:59', false],
    ['00:30', false],
  ])('10:00-23:00 at %s is open: %s', (time, open) => {
    expect(isWithinHours(...day, at(time))).toBe(open);
  });
});

describe('hours past midnight', () => {
  it.each([
    ['17:59', false],
    ['18:00', true],
    ['23:59', true],
    ['00:00', true],
    ['00:30', true],
    ['01:59', true],
    ['02:00', false],
    ['10:00', false],
  ])('18:00-02:00 at %s is open: %s', (time, open) => {
    expect(isWithinHours(...night, at(time))).toBe(open);
  });

  it('handles closing exactly at midnight', () => {
    expect(isWithinHours(450, 0, at('23:59'))).toBe(true);
    expect(isWithinHours(450, 0, at('00:00'))).toBe(false);
  });

  it('treats midnight to midnight as always open', () => {
    expect(isWithinHours(0, 0, at('03:00'))).toBe(true);
    expect(openState(restaurant({ opensMin: 0, closesMin: 0 }), at('03:00'))).toMatchObject({
      is_open: true,
      closes_at: null,
    });
  });
});

describe('when it opens next', () => {
  const state = (time: string, hours = {}) => openState(restaurant(hours), at(time));

  it('says today before opening and tomorrow after closing', () => {
    expect(state('09:00')).toMatchObject({ opens_at: '10:00', opens_day: 'today' });
    expect(state('23:30')).toMatchObject({ opens_at: '10:00', opens_day: 'tomorrow' });
    expect(state('00:30')).toMatchObject({ opens_at: '10:00', opens_day: 'today' });
  });

  it('gives a late-night place its evening opening', () => {
    const hours = { opensMin: 1080, closesMin: 120 };
    expect(state('02:30', hours)).toMatchObject({ opens_at: '18:00', opens_day: 'today' });
    expect(state('00:30', hours)).toMatchObject({ is_open: true, closes_at: '02:00' });
  });
});
