import {
  mergeIntervals,
  totalMinutes,
  type Interval,
} from '../contributions/contribution-math';
import {
  isDayOff,
  isHalfDayHoliday,
  type CalendarFacts,
} from './work-calendar';
import { dayKey } from './work-item-capacity';
import { describeDay, shiftWindow } from './work-roster-rules';
import { expectationOn, type PersonSchedule } from './work-schedule-capacity';

/*
 * DP-MASTER WP-38.S3. How much of a person's NET CAPACITY an equipment or asset
 * outage removed. Kept pure so every figure can be reproduced by hand.
 *
 * The rules, each tested directly in work-downtime-capacity.spec.ts:
 *   1. Outage intervals are first merged as a UNION: two overlapping outages (or the
 *      same outage entered twice) remove the same minute once.
 *   2. Only time inside the person's scheduled working window on a working day can
 *      be removed. An outage overnight, on a weekend, or over approved leave or a
 *      holiday removes nothing - that capacity was already not there.
 *   3. A day never loses more than the minutes it had left after a half-day holiday.
 *   4. Nothing here touches recognised effort. Capacity shrinks; what people did is
 *      read from approved time and verified evidence exactly as before.
 */

const DAY = 86_400_000;
const STANDARD_START = '09:00';
const STANDARD_END = '17:00';
const STANDARD_DAY_MINUTES = 8 * 60;

export type DowntimeCapacity = {
  /** Minutes of net capacity removed in the period. */
  minutes: number;
  /** The same figure by UTC calendar day (only days that lost something). */
  byDay: Record<string, number>;
};

export function downtimeCapacityMinutes(input: {
  from: Date;
  to: Date;
  employeeId: string;
  schedule: PersonSchedule | undefined;
  calendar: CalendarFacts;
  intervals: Interval[];
}): DowntimeCapacity {
  const union = mergeIntervals(input.intervals);
  const out: DowntimeCapacity = { minutes: 0, byDay: {} };
  if (!union.length) return out;
  const start = Date.UTC(
    input.from.getUTCFullYear(),
    input.from.getUTCMonth(),
    input.from.getUTCDate(),
  );
  const periodStart = input.from.getTime();
  const periodEnd = input.to.getTime();
  for (let t = start; t < periodEnd; t += DAY) {
    const day = dayKey(new Date(t));
    const view = input.schedule?.scheduleOn(day) ?? null;
    let available: number;
    let window: { start: Date; end: Date } | null;
    if (view) {
      const expectation = expectationOn(view, day);
      if (!expectation.working) continue;
      available = expectation.minutes;
      window = describeDay(view, day).window;
    } else {
      // No schedule applies: the plain Monday-to-Friday day netCapacity assumes.
      const weekday = new Date(t).getUTCDay();
      if (weekday === 0 || weekday === 6) continue;
      available = STANDARD_DAY_MINUTES;
      window = shiftWindow(day, {
        startTime: STANDARD_START,
        endTime: STANDARD_END,
        timezone: 'UTC',
      });
    }
    if (!window) continue; // cannot be placed on the clock, so removes nothing
    if (isDayOff(input.calendar, input.employeeId, day).off) continue;
    if (isHalfDayHoliday(input.calendar, input.employeeId, day)) {
      available -= Math.round(available / 2);
    }
    const wStart = Math.max(window.start.getTime(), periodStart);
    const wEnd = Math.min(window.end.getTime(), periodEnd);
    if (wEnd <= wStart) continue;
    const inside: Interval[] = [];
    for (const i of union) {
      const s = Math.max(i.start, wStart);
      const e = Math.min(i.end, wEnd);
      if (e > s) inside.push({ start: s, end: e });
    }
    const removed = Math.min(available, totalMinutes(inside));
    if (removed > 0) {
      out.minutes += removed;
      out.byDay[day] = removed;
    }
  }
  return out;
}
