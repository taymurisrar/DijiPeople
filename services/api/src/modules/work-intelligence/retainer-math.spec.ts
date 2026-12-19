import { reconcileEvidence } from './utilization-math';
import {
  intervalMonthsFor,
  periodBounds,
  periodOn,
  retainerBalance,
  windowsCollide,
} from './retainer-math';
import { zonedMidnight } from './work-zone';

/* Retainer periods and balances, every figure worked by hand (WP-15.S2 residual 2). */
const NY = 'America/New_York';
const utc = (iso: string) => Date.parse(iso);
const hours = (a: number, b: number) => (b - a) / 3_600_000;

describe('retainer periods', () => {
  it('maps the period kinds to months', () => {
    expect(intervalMonthsFor('MONTHLY', null)).toBe(1);
    expect(intervalMonthsFor('QUARTERLY', null)).toBe(3);
    expect(intervalMonthsFor('ANNUAL', null)).toBe(12);
    expect(intervalMonthsFor('EVERY_N_MONTHS', 2)).toBe(2);
    expect(intervalMonthsFor('EVERY_N_MONTHS', null)).toBeNull();
    expect(intervalMonthsFor('EVERY_N_MONTHS', 13)).toBeNull();
  });

  it('rolls a monthly period over on the anchor day', () => {
    // Anchor the 15th: 15 Mar belongs to the period that began 15 Mar.
    expect(periodOn('2026-01-15', 1, '2026-03-15')).toEqual({
      index: 2,
      startLabel: '2026-03-15',
      endLabel: '2026-04-15',
    });
    // The day before belongs to the previous period.
    expect(periodOn('2026-01-15', 1, '2026-03-14').startLabel).toBe(
      '2026-02-15',
    );
  });

  it('clamps an anchor on the 31st without drifting', () => {
    expect(periodBounds('2026-01-31', 1, 1)).toEqual({
      index: 1,
      startLabel: '2026-02-28',
      endLabel: '2026-03-31',
    });
    expect(periodOn('2026-01-31', 1, '2026-03-30').index).toBe(1);
    expect(periodOn('2026-01-31', 1, '2026-03-31').index).toBe(2);
  });

  it('runs quarterly and annual from the anchor and reaches back before it', () => {
    expect(periodOn('2026-01-01', 3, '2026-08-20').startLabel).toBe(
      '2026-07-01',
    );
    expect(periodOn('2026-01-01', 12, '2027-12-31').startLabel).toBe(
      '2027-01-01',
    );
    expect(periodOn('2026-01-01', 1, '2025-12-31').index).toBe(-1);
  });

  it('is a day shorter in hours across a spring-forward, by the zone', () => {
    // 15 Feb 00:00 EST = 05:00Z; 15 Mar 00:00 EDT = 04:00Z. 28 days less the lost hour.
    const feb = periodBounds('2026-01-15', 1, 1);
    expect(
      hours(zonedMidnight(feb.startLabel, NY), zonedMidnight(feb.endLabel, NY)),
    ).toBe(28 * 24 - 1);
    // 15 Mar -> 15 Apr is entirely EDT: 31 whole days.
    const mar = periodBounds('2026-01-15', 1, 2);
    expect(
      hours(zonedMidnight(mar.startLabel, NY), zonedMidnight(mar.endLabel, NY)),
    ).toBe(31 * 24);
  });

  it('counts a shift across the rollover once: 60 minutes each side, in the zone', () => {
    // 23:00 EDT 14 Mar (03:00Z) to 01:00 EDT 15 Mar (05:00Z); the boundary is 04:00Z.
    const shift = {
      id: 's',
      date: new Date('2026-03-14T00:00:00Z'),
      startTime: new Date('2026-03-15T03:00:00Z'),
      endTime: new Date('2026-03-15T05:00:00Z'),
      minutes: 120,
      billable: true,
      projectId: 'p',
    };
    const boundary = zonedMidnight('2026-03-15', NY);
    expect(boundary).toBe(utc('2026-03-15T04:00:00Z'));
    const before = reconcileEvidence({
      from: new Date(zonedMidnight('2026-02-15', NY)),
      to: new Date(boundary),
      timesheet: [shift],
      contributions: [],
      timeZone: NY,
    });
    const after = reconcileEvidence({
      from: new Date(boundary),
      to: new Date(zonedMidnight('2026-04-15', NY)),
      timesheet: [shift],
      contributions: [],
      timeZone: NY,
    });
    expect([before.recognisedMinutes, after.recognisedMinutes]).toEqual([
      60, 60,
    ]);
  });
});

describe('retainer balance', () => {
  it('has no carry-over by default: 600 allowed, 500 used, 100 left, 83 percent', () => {
    const b = retainerBalance({
      allocatedMinutes: 600,
      carryOver: 'NONE',
      consumedMinutes: 500,
      previousConsumedMinutes: 450,
    });
    expect(b).toMatchObject({
      available: true,
      carriedOverMinutes: 0,
      remainingMinutes: 100,
      hours: { burnPercent: 83, status: 'AT_RISK' },
    });
  });

  it('carries only the unused hours of the one period before: 150 more', () => {
    // Previous period used 450 of 600, so 150 carry; allocation 750, used 500.
    const b = retainerBalance({
      allocatedMinutes: 600,
      carryOver: 'UNUSED_HOURS_ONE_PERIOD',
      consumedMinutes: 500,
      previousConsumedMinutes: 450,
    });
    expect(b).toMatchObject({
      carriedOverMinutes: 150,
      remainingMinutes: 250,
      hours: { burnPercent: 67, status: 'WITHIN' },
    });
  });

  it('carries nothing without an earlier period, and never carries an overrun', () => {
    expect(
      retainerBalance({
        allocatedMinutes: 600,
        carryOver: 'UNUSED_HOURS_ONE_PERIOD',
        consumedMinutes: 0,
        previousConsumedMinutes: null,
      }),
    ).toMatchObject({ carriedOverMinutes: 0 });
    expect(
      retainerBalance({
        allocatedMinutes: 600,
        carryOver: 'UNUSED_HOURS_ONE_PERIOD',
        consumedMinutes: 0,
        previousConsumedMinutes: 900,
      }),
    ).toMatchObject({ carriedOverMinutes: 0 });
  });

  it('is unavailable, not zero, with no hours allocation', () => {
    expect(
      retainerBalance({
        allocatedMinutes: null,
        carryOver: 'NONE',
        consumedMinutes: 90,
        previousConsumedMinutes: null,
      }),
    ).toEqual({ available: false, reason: 'UNAVAILABLE_NO_HOURS_ALLOCATION' });
  });

  it('detects colliding effective windows', () => {
    const a = { effectiveFrom: '2026-01-01', effectiveTo: '2026-06-30' };
    expect(
      windowsCollide(a, { effectiveFrom: '2026-06-30', effectiveTo: null }),
    ).toBe(true);
    expect(
      windowsCollide(a, { effectiveFrom: '2026-07-01', effectiveTo: null }),
    ).toBe(false);
  });
});
