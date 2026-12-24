/*
 * DP-MASTER WP-13.S5. The rules of a service case that need no database: which status may follow which,
 * and the SLA clock.
 *
 * The clock counts business minutes on the tenant calendar (its time zone, weekend days and holidays,
 * plus the queue's working hours). It is computed here, on the server, and only ever from the stored
 * state and the server's own "now": a client never supplies a time. Pausing and resuming are explicit
 * acts (a case waiting on its requester pauses; the requester answering resumes), each of which settles
 * the minutes used so far, so the same history always yields the same due time.
 */

export type CaseStatus =
  | 'OPEN'
  | 'IN_PROGRESS'
  | 'PENDING_REQUESTER'
  | 'RESOLVED'
  | 'CLOSED'
  | 'CANCELLED';

export const CASE_TRANSITIONS: Readonly<Record<CaseStatus, CaseStatus[]>> = {
  OPEN: ['IN_PROGRESS', 'PENDING_REQUESTER', 'RESOLVED', 'CANCELLED'],
  IN_PROGRESS: ['PENDING_REQUESTER', 'RESOLVED', 'CANCELLED'],
  PENDING_REQUESTER: ['IN_PROGRESS', 'RESOLVED', 'CANCELLED'],
  RESOLVED: ['CLOSED', 'IN_PROGRESS'],
  CLOSED: [],
  CANCELLED: [],
};

export const canTransition = (from: CaseStatus, to: CaseStatus) =>
  CASE_TRANSITIONS[from].includes(to);

/** Statuses in which the work is still live: the SLA clock runs or is paused, never stopped. */
export const LIVE_STATUSES: CaseStatus[] = [
  'OPEN',
  'IN_PROGRESS',
  'PENDING_REQUESTER',
];

// --------------------------------------------------------------------------- calendar

export interface BusinessCalendar {
  timeZone: string;
  /** 0 = Sunday .. 6 = Saturday. */
  weekendDays: readonly number[];
  /** Local dates ("YYYY-MM-DD") that are not working days. */
  holidays: ReadonlySet<string>;
  startMinute: number;
  endMinute: number;
}

export const WEEKDAY_INDEX: Readonly<Record<string, number>> = {
  SUNDAY: 0,
  MONDAY: 1,
  TUESDAY: 2,
  WEDNESDAY: 3,
  THURSDAY: 4,
  FRIDAY: 5,
  SATURDAY: 6,
};

const MS_MINUTE = 60_000;
const MAX_DAYS = 3660;

interface LocalParts {
  y: number;
  m: number;
  d: number;
  dow: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
const formatterFor = (timeZone: string) => {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
};

/** True when the zone name is one the runtime knows. */
export const isTimeZone = (timeZone: string) => {
  try {
    formatterFor(timeZone);
    return true;
  } catch {
    return false;
  }
};

const offsetMs = (utcMs: number, timeZone: string) => {
  const parts = formatterFor(timeZone).formatToParts(new Date(utcMs));
  const get = (t: string) =>
    Number(parts.find((p) => p.type === t)?.value ?? '0');
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return asUtc - Math.floor(utcMs / 1000) * 1000;
};

const localParts = (utcMs: number, timeZone: string): LocalParts => {
  const shifted = new Date(utcMs + offsetMs(utcMs, timeZone));
  return {
    y: shifted.getUTCFullYear(),
    m: shifted.getUTCMonth() + 1,
    d: shifted.getUTCDate(),
    dow: shifted.getUTCDay(),
  };
};

/** The instant at which the zone's wall clock reads the given date and minute of day. */
const localToUtc = (
  y: number,
  m: number,
  d: number,
  minute: number,
  timeZone: string,
) => {
  const guess = Date.UTC(y, m - 1, d, 0, minute);
  let utc = guess - offsetMs(guess, timeZone);
  utc = guess - offsetMs(utc, timeZone);
  return utc;
};

const dateKey = (p: LocalParts) =>
  `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;

const isWorkingDay = (p: LocalParts, cal: BusinessCalendar) =>
  !cal.weekendDays.includes(p.dow) && !cal.holidays.has(dateKey(p));

/** Walk the working windows from `from`, calling `visit(windowStartMs, windowEndMs)`; stop when it returns true. */
const eachWindow = (
  fromMs: number,
  cal: BusinessCalendar,
  visit: (startMs: number, endMs: number) => boolean,
) => {
  let cursor = fromMs;
  for (let i = 0; i < MAX_DAYS; i += 1) {
    const p = localParts(cursor, cal.timeZone);
    if (isWorkingDay(p, cal)) {
      const winStart = localToUtc(p.y, p.m, p.d, cal.startMinute, cal.timeZone);
      const winEnd = localToUtc(p.y, p.m, p.d, cal.endMinute, cal.timeZone);
      const start = Math.max(cursor, winStart);
      if (start < winEnd && visit(start, winEnd)) return;
    }
    cursor = localToUtc(p.y, p.m, p.d + 1, 0, cal.timeZone);
  }
};

/** The instant `minutes` of business time after `start`. */
export const addBusinessMinutes = (
  start: Date,
  minutes: number,
  cal: BusinessCalendar,
): Date => {
  if (minutes <= 0) return start;
  let remaining = minutes;
  let result = start.getTime();
  eachWindow(start.getTime(), cal, (from, to) => {
    const available = (to - from) / MS_MINUTE;
    if (available >= remaining) {
      result = from + remaining * MS_MINUTE;
      remaining = 0;
      return true;
    }
    remaining -= available;
    return false;
  });
  return new Date(
    remaining > 0 ? start.getTime() + minutes * MS_MINUTE : result,
  );
};

/** Whole business minutes between two instants (zero when `to` is not after `from`). */
export const businessMinutesBetween = (
  from: Date,
  to: Date,
  cal: BusinessCalendar,
): number => {
  if (to.getTime() <= from.getTime()) return 0;
  let total = 0;
  eachWindow(from.getTime(), cal, (start, end) => {
    if (start >= to.getTime()) return true;
    total += (Math.min(end, to.getTime()) - start) / MS_MINUTE;
    return end >= to.getTime();
  });
  return Math.floor(total);
};

// --------------------------------------------------------------------------- the clock

export type ClockState = 'NONE' | 'RUNNING' | 'PAUSED' | 'STOPPED';

export interface Clock {
  state: ClockState;
  targetMinutes: number | null;
  consumedMinutes: number;
  runningSince: Date | null;
  dueAt: Date | null;
}

export const noClock = (): Clock => ({
  state: 'NONE',
  targetMinutes: null,
  consumedMinutes: 0,
  runningSince: null,
  dueAt: null,
});

const dueFor = (
  now: Date,
  target: number,
  consumed: number,
  cal: BusinessCalendar,
) => addBusinessMinutes(now, Math.max(target - consumed, 0), cal);

export const startClock = (
  now: Date,
  targetMinutes: number,
  cal: BusinessCalendar,
): Clock => ({
  state: 'RUNNING',
  targetMinutes,
  consumedMinutes: 0,
  runningSince: now,
  dueAt: dueFor(now, targetMinutes, 0, cal),
});

/** Settle the minutes used up to `now` and stop counting. Only a running clock changes. */
export const pauseClock = (
  clock: Clock,
  now: Date,
  cal: BusinessCalendar,
): Clock => {
  if (clock.state !== 'RUNNING' || !clock.runningSince) return clock;
  return {
    ...clock,
    state: 'PAUSED',
    consumedMinutes:
      clock.consumedMinutes +
      businessMinutesBetween(clock.runningSince, now, cal),
    runningSince: null,
    dueAt: null,
  };
};

/** Count again from `now`, with the minutes still to spend. Only a paused clock resumes. */
export const resumeClock = (
  clock: Clock,
  now: Date,
  cal: BusinessCalendar,
): Clock => {
  if (clock.state !== 'PAUSED' || clock.targetMinutes === null) return clock;
  return {
    ...clock,
    state: 'RUNNING',
    runningSince: now,
    dueAt: dueFor(now, clock.targetMinutes, clock.consumedMinutes, cal),
  };
};

/** The work is over: settle and stop for good (a reopened case restarts it through `restartClock`). */
export const stopClock = (
  clock: Clock,
  now: Date,
  cal: BusinessCalendar,
): Clock => {
  if (clock.state === 'NONE' || clock.state === 'STOPPED') return clock;
  const settled = pauseClock(clock, now, cal);
  return { ...settled, state: 'STOPPED', runningSince: null, dueAt: null };
};

/** A resolved case is reopened: the minutes already used still count against the target. */
export const restartClock = (
  clock: Clock,
  now: Date,
  cal: BusinessCalendar,
): Clock => {
  if (clock.state !== 'STOPPED' || clock.targetMinutes === null) return clock;
  return {
    ...clock,
    state: 'RUNNING',
    runningSince: now,
    dueAt: dueFor(now, clock.targetMinutes, clock.consumedMinutes, cal),
  };
};

export type SlaView =
  | 'NONE'
  | 'ON_TRACK'
  | 'DUE_SOON'
  | 'BREACHED'
  | 'PAUSED'
  | 'MET';

/** What a person is shown. A stopped clock is MET unless the case was already breached. */
export const slaView = (
  clock: Clock,
  breached: boolean,
  now: Date,
  dueSoonMinutes: number | null,
  cal: BusinessCalendar,
): SlaView => {
  if (clock.state === 'NONE') return 'NONE';
  if (breached) return 'BREACHED';
  if (clock.state === 'STOPPED') return 'MET';
  if (clock.state === 'PAUSED') return 'PAUSED';
  if (clock.dueAt && now.getTime() >= clock.dueAt.getTime()) return 'BREACHED';
  if (clock.dueAt && dueSoonMinutes && dueSoonMinutes > 0) {
    if (businessMinutesBetween(now, clock.dueAt, cal) <= dueSoonMinutes)
      return 'DUE_SOON';
  }
  return 'ON_TRACK';
};

export interface EscalationLevel {
  level: number;
  offsetMinutes: number;
}

/**
 * The highest level whose moment has come. A level fires `offsetMinutes` of business time after the
 * target is used up, so level 1 with offset 0 is "on breach". Nothing fires while the clock is paused or
 * stopped, because no minutes are being spent.
 */
export const dueEscalationLevel = (
  clock: Clock,
  now: Date,
  cal: BusinessCalendar,
  levels: EscalationLevel[],
): number => {
  if (
    clock.state !== 'RUNNING' ||
    !clock.runningSince ||
    clock.targetMinutes === null
  )
    return 0;
  const used =
    clock.consumedMinutes +
    businessMinutesBetween(clock.runningSince, now, cal);
  let reached = 0;
  for (const l of levels) {
    if (used >= clock.targetMinutes + l.offsetMinutes && l.level > reached)
      reached = l.level;
  }
  return reached;
};
