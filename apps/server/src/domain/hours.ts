/** Opening hours, in IST. Times are minutes from midnight; `closesMin < opensMin` runs past it. */
import type { OpenState } from '@twiggy/shared';
import { IST_OFFSET_MIN } from './clock.js';

export interface Hours {
  /** The dataset's closed flag. False beats any clock. */
  isActive: boolean;
  opensMin: number;
  closesMin: number;
}

export function istMinuteOfDay(now: Date): number {
  const minute = (Math.floor(now.getTime() / 60_000) + IST_OFFSET_MIN) % 1440;
  return (minute + 1440) % 1440;
}

export function formatMinute(minute: number): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(minute / 60))}:${two(minute % 60)}`;
}

/** Open from the opening minute up to, not including, the closing minute. Equal means all day. */
export function isWithinHours(opensMin: number, closesMin: number, now: Date): boolean {
  const minute = istMinuteOfDay(now);
  if (opensMin === closesMin) return true;
  if (opensMin < closesMin) return minute >= opensMin && minute < closesMin;
  return minute >= opensMin || minute < closesMin;
}

export function openState(hours: Hours, now: Date): OpenState {
  const allDay = hours.opensMin === hours.closesMin;
  const closesAt = allDay ? null : formatMinute(hours.closesMin);
  if (!hours.isActive) {
    return {
      is_open: false,
      closed_reason: 'TEMPORARILY_CLOSED',
      opens_at: null,
      opens_day: null,
      closes_at: null,
    };
  }
  if (isWithinHours(hours.opensMin, hours.closesMin, now)) {
    return {
      is_open: true,
      closed_reason: null,
      opens_at: null,
      opens_day: null,
      closes_at: closesAt,
    };
  }
  return {
    is_open: false,
    closed_reason: 'OUTSIDE_HOURS',
    opens_at: formatMinute(hours.opensMin),
    opens_day: hours.opensMin > istMinuteOfDay(now) ? 'today' : 'tomorrow',
    closes_at: closesAt,
  };
}
