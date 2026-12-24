import {
  rosterShiftMinutes,
  scheduleRowOn,
  expectationOn,
} from './work-schedule-capacity';
import type { ScheduleView } from './work-schedule-capacity';
import { zonedInstant } from './work-duty-schedule';

/*
 * DP-MASTER WP-09.S3. The pure half of the roster: what a person's shift on a day is,
 * the real time window it occupies, and whether two windows collide. Nothing here
 * reads a database, so overlap (overnight and DST included) is provable on its own.
 *
 * A shift's window is read in the SHIFT TEMPLATE'S timezone, not the server's or the
 * viewer's: 22:00-06:00 in Asia/Karachi is one fixed pair of instants whatever zone
 * the person asking happens to be in, and an offset change inside the span (a DST
 * switch) moves the instants, not the clock times a planner typed.
 */

export type ShiftWindow = { start: Date; end: Date };

export type WindowShift = {
  startTime: string;
  endTime: string;
  timezone: string;
};

/** What the roster resolved for one person on one day. */
export type EffectiveDay = {
  day: string;
  working: boolean;
  minutes: number;
  /** SCHEDULE = the pattern; the rest are roster entries and say how they got there. */
  source: 'SCHEDULE' | 'MANUAL' | 'SWAP' | 'OPEN_SHIFT';
  /** True when a roster entry marks the day off that the pattern would have worked. */
  rosteredOff: boolean;
  shiftId: string | null;
  shiftCode: string | null;
  shiftName: string | null;
  startTime: string | null;
  endTime: string | null;
  timezone: string | null;
  window: ShiftWindow | null;
};

const DAY_MS = 86_400_000;

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + n * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/** Every date from `from` through `to` inclusive. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export function clock(value: string | null | undefined): number | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(value ?? '');
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes >= 0 && minutes <= 1439 ? minutes : null;
}

/**
 * The instants a shift worked on `day` occupies. A shift that ends at or before it
 * starts on the clock ends the NEXT calendar morning, in its own zone.
 */
export function shiftWindow(
  day: string,
  shift: WindowShift,
): ShiftWindow | null {
  const from = clock(shift.startTime);
  const to = clock(shift.endTime);
  if (from === null || to === null) return null;
  const zone = shift.timezone || 'UTC';
  try {
    return {
      start: zonedInstant(day, from, zone),
      end: zonedInstant(to <= from ? addDays(day, 1) : day, to, zone),
    };
  } catch {
    return null;
  }
}

/** Half-open: a shift ending at 14:00 and one starting at 14:00 do not overlap. */
export function windowsOverlap(a: ShiftWindow, b: ShiftWindow): boolean {
  return (
    a.start.getTime() < b.end.getTime() && b.start.getTime() < a.end.getTime()
  );
}

export type NeighbourDay = { day: string; window: ShiftWindow | null };

/**
 * Which of the neighbouring days' shifts, if any, the candidate window collides
 * with. The caller passes the days either side of the candidate's own, so an
 * overnight shift spilling out of the day before is caught as readily as a late
 * shift running into the next morning's.
 */
export function firstOverlap(
  candidate: ShiftWindow,
  neighbours: readonly NeighbourDay[],
): NeighbourDay | null {
  for (const n of neighbours) {
    if (n.window && windowsOverlap(candidate, n.window)) return n;
  }
  return null;
}

/**
 * The first collision among the given days of a day-by-day set of windows: each
 * changed day with a window is checked against its two neighbours as they stand in
 * the set (so a change applied to both of them is judged as a whole, not piecemeal).
 */
export function findConflict(
  windows: ReadonlyMap<string, ShiftWindow | null>,
  changedDays: readonly string[],
): { day: string; against: string } | null {
  for (const day of changedDays) {
    const mine = windows.get(day);
    if (!mine) continue;
    for (const other of [addDays(day, -1), addDays(day, 1)]) {
      const theirs = windows.get(other);
      if (theirs && windowsOverlap(mine, theirs))
        return { day, against: other };
    }
  }
  return null;
}

/** The empty day: nothing scheduled, nothing rostered. */
function nothing(day: string): EffectiveDay {
  return {
    day,
    working: false,
    minutes: 0,
    source: 'SCHEDULE',
    rosteredOff: false,
    shiftId: null,
    shiftCode: null,
    shiftName: null,
    startTime: null,
    endTime: null,
    timezone: null,
    window: null,
  };
}

/**
 * The effective day for a person: the roster entry if one decided the day, otherwise
 * the schedule pattern. `view` is what PersonSchedule.scheduleOn(day) returned, so a
 * roster day already rides on it; null means no schedule and no roster entry.
 */
export function describeDay(
  view: ScheduleView | null,
  day: string,
): EffectiveDay {
  if (!view) return nothing(day);

  const roster = view.rosterDay?.day === day ? view.rosterDay : null;
  if (roster) {
    if (roster.isOff || !roster.shift) {
      return { ...nothing(day), source: roster.source, rosteredOff: true };
    }
    const s = roster.shift;
    return {
      day,
      working: true,
      minutes: rosterShiftMinutes(s),
      source: roster.source,
      rosteredOff: false,
      shiftId: s.id,
      shiftCode: s.code,
      shiftName: s.name,
      startTime: s.startTime,
      endTime: s.endTime,
      timezone: s.timezone,
      window: shiftWindow(day, s),
    };
  }

  const expectation = expectationOn(view, day);
  if (!expectation.working) return nothing(day);
  const row = scheduleRowOn(view, day);
  const shift =
    row?.shift?.isActive && row.shift.status === 'ACTIVE' ? row.shift : null;
  const startTime =
    shift?.startTime ?? row?.startTime ?? view.standardStartTime;
  const endTime = shift?.endTime ?? row?.endTime ?? view.standardEndTime;
  const timezone = shift?.timezone ?? view.timezone ?? 'UTC';
  return {
    day,
    working: true,
    minutes: expectation.minutes,
    source: 'SCHEDULE',
    rosteredOff: false,
    shiftId: shift?.id ?? null,
    shiftCode: shift?.code ?? null,
    shiftName: shift?.name ?? null,
    startTime,
    endTime,
    timezone,
    window: shiftWindow(day, { startTime, endTime, timezone }),
  };
}
