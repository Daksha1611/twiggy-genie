import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { createClock } from '../../src/domain/clock.js';
import { estimateEta, peakFactor } from '../../src/domain/eta.js';
import { istMinuteOfDay, openState } from '../../src/domain/hours.js';
import { at, PUNE, restaurant } from './fixtures.js';

describe('clock override', () => {
  const lateNight = () => at('03:30');

  it('uses the real clock when empty or unset', () => {
    expect(createClock('', lateNight)()).toEqual(at('03:30'));
    expect(createClock(undefined, lateNight)()).toEqual(at('03:30'));
    const before = Date.now();
    expect(createClock()().getTime()).toBeGreaterThanOrEqual(before);
  });

  it('holds the time of day on the current IST date', () => {
    expect(createClock('13:00', lateNight)()).toEqual(at('13:00'));
    expect(createClock('23:59', () => at('00:01'))()).toEqual(at('23:59'));
    // 20:00 UTC on the 20th is already the 21st in India.
    expect(createClock('13:00', () => new Date('2026-12-20T20:00:00Z'))()).toEqual(at('13:00'));
  });

  it('refuses a value that is not a time', () => {
    for (const value of ['1pm', '24:00', '13:60', '9:00', 'noon']) {
      expect(() => createClock(value), value).toThrow(/CLOCK_OVERRIDE_IST/);
      expect(() => loadConfig({ CLOCK_OVERRIDE_IST: value }), value).toThrow();
    }
    expect(loadConfig({}).CLOCK_OVERRIDE_IST).toBe('');
    expect(loadConfig({ CLOCK_OVERRIDE_IST: ' 13:00 ' }).CLOCK_OVERRIDE_IST).toBe('13:00');
  });

  it('drives opening hours', () => {
    const real = openState(restaurant(), createClock('', lateNight)());
    const held = openState(restaurant(), createClock('13:00', lateNight)());
    expect(real.is_open).toBe(false);
    expect(held.is_open).toBe(true);
  });

  it('drives the peak factor and the ETA', () => {
    const away = { lat: PUNE.lat + 0.05, lng: PUNE.lng };
    const eta = (override: string) =>
      estimateEta({
        from: away,
        to: PUNE,
        city: 'Pune',
        prepMin: 20,
        now: createClock(override, lateNight)(),
      });
    expect(peakFactor(createClock('13:00', lateNight)())).toBe(1.3);
    expect(eta('13:00').etaMin).toBeGreaterThan(eta('16:00').etaMin);
  });

  it('never opens a restaurant the data marks closed', () => {
    const closed = restaurant({ isActive: false });
    for (let hour = 0; hour < 24; hour++) {
      const now = createClock(`${String(hour).padStart(2, '0')}:00`, lateNight)();
      expect(openState(closed, now), `hour ${hour}`).toMatchObject({
        is_open: false,
        closed_reason: 'TEMPORARILY_CLOSED',
        opens_at: null,
      });
    }
    expect(istMinuteOfDay(at('00:00'))).toBe(0);
  });

  it('is the only place the domain reads the time', async () => {
    const root = fileURLToPath(new URL('../../src/domain/', import.meta.url));
    const files = (await readdir(root, { recursive: true })).filter(
      (file) => file.endsWith('.ts') && file !== 'clock.ts',
    );
    expect(files.length).toBeGreaterThan(8);
    for (const file of files) {
      const source = await readFile(`${root}${file}`, 'utf8');
      expect(source, file).not.toMatch(/new Date\(\s*\)|Date\.now\(/);
    }
  });
});
