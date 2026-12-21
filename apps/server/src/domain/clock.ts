/**
 * The one source of "business time": opening hours, ETA and peak hours all take `now` from a clock
 * made here. Confirmation expiry, order timestamps and the simulator must use real time, or a
 * frozen clock would keep a confirmation alive for ever.
 */
export type Clock = () => Date;

/** India has no daylight saving, so the offset is fixed. */
export const IST_OFFSET_MIN = 330;
export const CLOCK_OVERRIDE_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const DAY_MS = 86_400_000;

const realTime: Clock = () => new Date();

/**
 * With `overrideIst` ("13:00") the time of day is held there, on today's IST date. Empty or
 * missing means the real clock.
 */
export function createClock(overrideIst = '', real: Clock = realTime): Clock {
  if (!overrideIst) return real;
  if (!CLOCK_OVERRIDE_PATTERN.test(overrideIst)) {
    throw new Error(`CLOCK_OVERRIDE_IST must be HH:MM or empty, not "${overrideIst}"`);
  }
  const [hour, minute] = overrideIst.split(':').map(Number) as [number, number];
  const offsetMs = IST_OFFSET_MIN * 60_000;
  return () => {
    const dayStart = Math.floor((real().getTime() + offsetMs) / DAY_MS) * DAY_MS - offsetMs;
    return new Date(dayStart + (hour * 60 + minute) * 60_000);
  };
}
