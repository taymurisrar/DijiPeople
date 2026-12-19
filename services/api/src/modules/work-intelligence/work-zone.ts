/*
 * DP-MASTER WP-15.S2 residual 6. Calendar days in a named IANA zone.
 *
 * Overtime, the forecast start and retainer periods are all "per day" questions, and
 * the day a minute belongs to is the day on the WALL CLOCK of the person's effective
 * work-schedule zone (falling back to the tenant's zone), not the UTC day. A shift of
 * 22:00-06:00 in UTC+4 is 18:00-02:00 UTC: cut at UTC midnight it would split into
 * two days that never existed on the person's clock. Timestamps stay UTC everywhere;
 * only the cutting of them into days is zoned. A "day" is therefore 23, 24 or 25 hours
 * long on a daylight-saving transition.
 *
 * Pure, with no I/O, so every boundary can be reproduced by hand.
 */

const DAY_MS = 86_400_000;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(zone, f);
  }
  return f;
}

/** A usable IANA zone, or UTC. Never throws: a stored zone may predate validation. */
export function safeZone(zone: string | null | undefined): string {
  if (!zone) return 'UTC';
  try {
    formatterFor(zone);
    return zone;
  } catch {
    return 'UTC';
  }
}

function wallClock(ms: number, zone: string) {
  const parts: Record<string, number> = {};
  for (const p of formatterFor(zone).formatToParts(new Date(ms))) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value);
  }
  return parts;
}

/** Zone offset from UTC at an instant, in ms (positive east of Greenwich). */
export function zoneOffsetMs(ms: number, zone: string): number {
  const p = wallClock(ms, zone);
  const asUtc = Date.UTC(
    p.year,
    p.month - 1,
    p.day,
    p.hour,
    p.minute,
    p.second,
  );
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** The calendar date (YYYY-MM-DD) the instant falls on in the zone. */
export function zoneDayKey(ms: number, zone: string): string {
  if (zone === 'UTC') return new Date(ms).toISOString().slice(0, 10);
  const p = wallClock(ms, zone);
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

export function shiftLabel(label: string, days: number): string {
  return new Date(Date.parse(`${label}T00:00:00.000Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/**
 * The instant the zone's wall clock first reads `minutes` past midnight on that
 * calendar date (0 = midnight). A wall time that a spring-forward skips resolves to
 * the first instant after the gap; one a fall-back repeats resolves to its first pass.
 */
export function clockInstant(label: string, zone: string, minutes = 0): number {
  const guess = Date.parse(`${label}T00:00:00.000Z`) + minutes * 60_000;
  if (zone === 'UTC') return guess;
  // Two passes settle the offset even when it changes between the guess and the answer.
  let t = guess - zoneOffsetMs(guess, zone);
  t = guess - zoneOffsetMs(t, zone);
  const p = wallClock(t, zone);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  // The wall time did not exist (the clock jumped over it): the day starts after the gap.
  return wall === guess ? t : t + (guess - wall);
}

/** The instant the zone's wall clock first reads 00:00 on that calendar date. */
export function zonedMidnight(label: string, zone: string): number {
  return clockInstant(label, zone, 0);
}

/**
 * The WORK day an instant belongs to when days begin `startMinutes` after local
 * midnight. 0 is the calendar day. A person whose shift runs 22:00-06:00 has days that
 * begin at 06:00 (360), so the whole shift is one work day, the one it started on.
 */
export function zoneWorkDayKey(
  ms: number,
  zone: string,
  startMinutes = 0,
): string {
  if (startMinutes === 0) return zoneDayKey(ms, zone);
  const p = wallClock(ms, zone);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return new Date(wall - startMinutes * 60_000).toISOString().slice(0, 10);
}

/** The first work-day boundary strictly after `ms`. */
export function nextWorkDayBoundary(
  ms: number,
  zone: string,
  startMinutes = 0,
): number {
  return clockInstant(
    shiftLabel(zoneWorkDayKey(ms, zone, startMinutes), 1),
    zone,
    startMinutes,
  );
}

/** [start, end) of the calendar date in the zone, in UTC instants. */
export function zonedDayBounds(label: string, zone: string) {
  return {
    start: zonedMidnight(label, zone),
    end: zonedMidnight(shiftLabel(label, 1), zone),
  };
}

/** The instant of the first local midnight strictly after `ms`. */
export function nextZonedMidnight(ms: number, zone: string): number {
  return zonedMidnight(shiftLabel(zoneDayKey(ms, zone), 1), zone);
}

/** A calendar label as the UTC-midnight Date the capacity loop counts days with. */
export function labelAsDate(label: string): Date {
  return new Date(`${label}T00:00:00.000Z`);
}

/** Whole calendar months added to a date label; the day clamps to the month's length. */
export function addMonthsLabel(label: string, months: number): string {
  const [y, m, d] = label.split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  const year = Math.floor(total / 12);
  const month = total - year * 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
