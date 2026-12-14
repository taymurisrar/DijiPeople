import {
  dateOnlyToDate,
  isoWeekdayOfDate,
  isValidTimezone,
  localDateInZone,
  zonedInstant,
} from '../work-items/work-duty-schedule';

/*
 * DP-MASTER WP-29.S1. The pure calendar rules of a digest: which period a moment
 * belongs to in the SUBSCRIPTION'S zone, and whether the digest is due yet.
 *
 * Everything is read in the subscription's own IANA zone. The same instant is
 * Tuesday in Auckland and Monday in Los Angeles, so the period key, the weekday
 * test and the send time are all computed from the local calendar date, never from
 * the server's clock or the UTC date. No I/O, so every rule is tested directly.
 *
 * The digest reports on the PREVIOUS complete local period (what happened), and its
 * key names the CURRENT local period (when it is sent). A weekly digest sent on
 * Monday morning therefore describes last week, not the few hours since midnight.
 */
export type DigestCadenceName =
  | 'DAILY'
  | 'WEEKLY'
  | 'MONTHLY'
  | 'EXCEPTION_ONLY';

export type DigestPeriod = {
  /** One run per (subscription, periodKey): the idempotency key. */
  periodKey: string;
  /** The local calendar date the period key was taken from. */
  localDate: string;
  /** The complete period the digest reports on. */
  periodStart: Date;
  periodEnd: Date;
};

export type DigestScheduleInput = {
  cadence: DigestCadenceName;
  sendWeekdays: readonly number[];
  sendMinutes: number;
  timezone: string;
};

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

function addDays(date: string, days: number): string {
  return new Date(dateOnlyToDate(date).getTime() + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/** ISO 8601 week of a calendar date: the year the week belongs to and its number. */
export function isoWeekOf(date: string): { year: number; week: number } {
  const at = dateOnlyToDate(date);
  // The Thursday of this week decides which year the week belongs to.
  const thursday = new Date(
    at.getTime() + (4 - isoWeekdayOfDate(date)) * 86_400_000,
  );
  const year = thursday.getUTCFullYear();
  const jan1 = Date.UTC(year, 0, 1);
  const week = Math.floor((thursday.getTime() - jan1) / (7 * 86_400_000)) + 1;
  return { year, week };
}

/** The Monday of the ISO week a calendar date is in. */
export function isoWeekStart(date: string): string {
  return addDays(date, 1 - isoWeekdayOfDate(date));
}

function firstOfMonth(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

function firstOfPreviousMonth(date: string): string {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  return m === 1 ? `${pad(y - 1, 4)}-12-01` : `${pad(y, 4)}-${pad(m - 1)}-01`;
}

/** The period a moment falls in, for one cadence and zone. */
export function digestPeriod(
  cadence: DigestCadenceName,
  now: Date,
  timezone: string,
): DigestPeriod {
  if (!isValidTimezone(timezone)) {
    throw new RangeError(`Unknown timezone: ${String(timezone)}`);
  }
  const localDate = localDateInZone(now, timezone);
  const at = (date: string) => zonedInstant(date, 0, timezone);
  switch (cadence) {
    case 'WEEKLY': {
      const { year, week } = isoWeekOf(localDate);
      const thisMonday = isoWeekStart(localDate);
      return {
        periodKey: `W:${pad(year, 4)}-W${pad(week)}`,
        localDate,
        periodStart: at(addDays(thisMonday, -7)),
        periodEnd: at(thisMonday),
      };
    }
    case 'MONTHLY': {
      const thisMonth = firstOfMonth(localDate);
      return {
        periodKey: `M:${localDate.slice(0, 7)}`,
        localDate,
        periodStart: at(firstOfPreviousMonth(localDate)),
        periodEnd: at(thisMonth),
      };
    }
    case 'EXCEPTION_ONLY':
      return {
        periodKey: `E:${localDate}`,
        localDate,
        periodStart: at(addDays(localDate, -1)),
        periodEnd: at(localDate),
      };
    case 'DAILY':
    default:
      return {
        periodKey: `D:${localDate}`,
        localDate,
        periodStart: at(addDays(localDate, -1)),
        periodEnd: at(localDate),
      };
  }
}

/**
 * Is this digest due at `now`? True once the local send time of an ALLOWED weekday
 * has passed in the current period. A missed tick therefore catches up on the next
 * one, and the unique (subscription, periodKey) row stops the catch-up becoming a
 * second send. An empty weekday set means any day, so a weekly digest then goes out
 * on the first tick of the ISO week.
 */
export function digestDue(
  schedule: DigestScheduleInput,
  now: Date,
): { due: boolean; period: DigestPeriod; sendAt: Date } {
  const period = digestPeriod(schedule.cadence, now, schedule.timezone);
  const weekday = isoWeekdayOfDate(period.localDate);
  const weekdayAllowed =
    schedule.sendWeekdays.length === 0 ||
    schedule.sendWeekdays.includes(weekday);
  const sendAt = zonedInstant(
    period.localDate,
    schedule.sendMinutes,
    schedule.timezone,
  );
  return {
    due: weekdayAllowed && now.getTime() >= sendAt.getTime(),
    period,
    sendAt,
  };
}

/** A human label for a period, used in mail and the list. */
export function periodLabel(period: DigestPeriod, timezone: string): string {
  const from = localDateInZone(period.periodStart, timezone);
  const to = addDays(localDateInZone(period.periodEnd, timezone), -1);
  return from === to ? from : `${from} to ${to}`;
}
