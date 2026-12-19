import {
  digestDue,
  digestPeriod,
  isoWeekOf,
  periodLabel,
} from './digest-schedule';

/*
 * WP-29.S1. Cadence math, hand-calculated. 2026-12-14 is a Monday; 2026 starts on a
 * Thursday, so it has 53 ISO weeks and 2027-01-01 (a Friday) is still in 2026-W53.
 */
const iso = (d: Date) => d.toISOString();

describe('digestPeriod', () => {
  it('names the local day, reporting on the day before it', () => {
    const p = digestPeriod('DAILY', new Date('2026-12-14T09:00:00Z'), 'UTC');
    expect(p.periodKey).toBe('D:2026-12-14');
    expect(iso(p.periodStart)).toBe('2026-12-13T00:00:00.000Z');
    expect(iso(p.periodEnd)).toBe('2026-12-14T00:00:00.000Z');
  });

  it('reads the same instant as different days in different zones', () => {
    // 20:00Z on the 13th is 09:00 on the 14th in Auckland (+13) and 12:00 on the
    // 13th in Los Angeles (-8).
    const at = new Date('2026-12-13T20:00:00Z');
    expect(digestPeriod('DAILY', at, 'Pacific/Auckland').periodKey).toBe(
      'D:2026-12-14',
    );
    expect(digestPeriod('DAILY', at, 'America/Los_Angeles').periodKey).toBe(
      'D:2026-12-13',
    );
    expect(iso(digestPeriod('DAILY', at, 'Pacific/Auckland').periodEnd)).toBe(
      '2026-12-13T11:00:00.000Z',
    );
  });

  it('keys a week by ISO week and reports on the previous Monday-to-Monday', () => {
    const p = digestPeriod('WEEKLY', new Date('2026-12-16T12:00:00Z'), 'UTC');
    expect(p.periodKey).toBe('W:2026-W51');
    expect(iso(p.periodStart)).toBe('2026-12-07T00:00:00.000Z');
    expect(iso(p.periodEnd)).toBe('2026-12-14T00:00:00.000Z');
  });

  it('puts the first days of January in the ISO year they belong to', () => {
    expect(isoWeekOf('2027-01-01')).toEqual({ year: 2026, week: 53 });
    expect(isoWeekOf('2024-12-30')).toEqual({ year: 2025, week: 1 });
    expect(isoWeekOf('2026-01-01')).toEqual({ year: 2026, week: 1 });
    expect(
      digestPeriod('WEEKLY', new Date('2027-01-01T12:00:00Z'), 'UTC').periodKey,
    ).toBe('W:2026-W53');
  });

  it('keys a month and reports on the previous calendar month, across a year end', () => {
    const p = digestPeriod('MONTHLY', new Date('2027-01-15T00:00:00Z'), 'UTC');
    expect(p.periodKey).toBe('M:2027-01');
    expect(iso(p.periodStart)).toBe('2026-12-01T00:00:00.000Z');
    expect(iso(p.periodEnd)).toBe('2027-01-01T00:00:00.000Z');
  });

  it('keeps an exception-only digest on the daily key space of its own', () => {
    const p = digestPeriod(
      'EXCEPTION_ONLY',
      new Date('2026-12-14T09:00:00Z'),
      'UTC',
    );
    expect(p.periodKey).toBe('E:2026-12-14');
  });

  it('measures a 23-hour day when the zone springs forward', () => {
    // New York moved clocks at 02:00 on 2026-03-08: that Sunday has 23 hours.
    const p = digestPeriod(
      'DAILY',
      new Date('2026-03-09T15:00:00Z'),
      'America/New_York',
    );
    expect(p.periodKey).toBe('D:2026-03-09');
    expect(iso(p.periodStart)).toBe('2026-03-08T05:00:00.000Z');
    expect(iso(p.periodEnd)).toBe('2026-03-09T04:00:00.000Z');
    expect(p.periodEnd.getTime() - p.periodStart.getTime()).toBe(
      23 * 3_600_000,
    );
  });

  it('refuses an unknown zone', () => {
    expect(() => digestPeriod('DAILY', new Date(), 'Mars/Olympus')).toThrow(
      /Unknown timezone/,
    );
  });

  it('labels a one-day and a multi-day period', () => {
    const day = digestPeriod('DAILY', new Date('2026-12-14T09:00:00Z'), 'UTC');
    expect(periodLabel(day, 'UTC')).toBe('2026-12-13');
    const week = digestPeriod(
      'WEEKLY',
      new Date('2026-12-16T12:00:00Z'),
      'UTC',
    );
    expect(periodLabel(week, 'UTC')).toBe('2026-12-07 to 2026-12-13');
  });
});

describe('digestDue', () => {
  const daily = {
    cadence: 'DAILY' as const,
    sendWeekdays: [] as number[],
    sendMinutes: 480,
    timezone: 'UTC',
  };

  it('is due from the local send time and not before', () => {
    expect(digestDue(daily, new Date('2026-12-14T07:59:00Z')).due).toBe(false);
    expect(digestDue(daily, new Date('2026-12-14T08:00:00Z')).due).toBe(true);
    expect(digestDue(daily, new Date('2026-12-14T23:59:00Z')).due).toBe(true);
  });

  it('judges the send time in the subscription zone, not the server zone', () => {
    const tokyo = { ...daily, timezone: 'Asia/Tokyo' }; // +9
    // 08:00 Tokyo on the 14th is 23:00Z on the 13th.
    expect(digestDue(tokyo, new Date('2026-12-13T22:59:00Z')).due).toBe(false);
    expect(digestDue(tokyo, new Date('2026-12-13T23:00:00Z')).due).toBe(true);
    expect(
      digestDue(tokyo, new Date('2026-12-13T23:00:00Z')).period.periodKey,
    ).toBe('D:2026-12-14');
  });

  it('honours the weekday set, in the subscription zone', () => {
    const mondays = { ...daily, sendWeekdays: [1] };
    expect(digestDue(mondays, new Date('2026-12-14T09:00:00Z')).due).toBe(true);
    expect(digestDue(mondays, new Date('2026-12-15T09:00:00Z')).due).toBe(
      false,
    );
    // 20:00Z Sunday is already Monday morning in Auckland.
    const auckland = { ...mondays, timezone: 'Pacific/Auckland' };
    expect(digestDue(auckland, new Date('2026-12-13T20:00:00Z')).due).toBe(
      true,
    );
    expect(
      digestDue(
        { ...mondays, timezone: 'America/Los_Angeles' },
        new Date('2026-12-14T09:00:00Z'),
      ).due,
    ).toBe(false); // still Monday 01:00 in Los Angeles, before 08:00
  });

  it('catches a missed weekly tick up on the next allowed day, under one key', () => {
    const weekly = {
      cadence: 'WEEKLY' as const,
      sendWeekdays: [1, 2],
      sendMinutes: 480,
      timezone: 'UTC',
    };
    const monday = digestDue(weekly, new Date('2026-12-14T09:00:00Z'));
    const tuesday = digestDue(weekly, new Date('2026-12-15T09:00:00Z'));
    const wednesday = digestDue(weekly, new Date('2026-12-16T09:00:00Z'));
    expect([monday.due, tuesday.due, wednesday.due]).toEqual([
      true,
      true,
      false,
    ]);
    // The unique (subscription, key) row is what stops Tuesday sending again.
    expect(monday.period.periodKey).toBe(tuesday.period.periodKey);
  });

  it('with no weekday set, a weekly digest is due from the first tick of its week', () => {
    const weekly = {
      cadence: 'WEEKLY' as const,
      sendWeekdays: [] as number[],
      sendMinutes: 0,
      timezone: 'UTC',
    };
    expect(digestDue(weekly, new Date('2026-12-14T00:00:00Z')).due).toBe(true);
  });

  it('lands the send time on the wall clock on either side of a DST change', () => {
    const ny = { ...daily, timezone: 'America/New_York' };
    // 08:00 EST (UTC-5) before the change, 08:00 EDT (UTC-4) after it.
    expect(digestDue(ny, new Date('2026-03-07T12:59:00Z')).due).toBe(false);
    expect(digestDue(ny, new Date('2026-03-07T13:00:00Z')).due).toBe(true);
    expect(digestDue(ny, new Date('2026-03-09T11:59:00Z')).due).toBe(false);
    expect(digestDue(ny, new Date('2026-03-09T12:00:00Z')).due).toBe(true);
  });

  it('does not fail on a send time inside the skipped hour', () => {
    const ny = { ...daily, timezone: 'America/New_York', sendMinutes: 150 }; // 02:30
    const due = digestDue(ny, new Date('2026-03-08T12:00:00Z'));
    expect(due.period.periodKey).toBe('D:2026-03-08');
    expect(due.due).toBe(true);
  });
});
