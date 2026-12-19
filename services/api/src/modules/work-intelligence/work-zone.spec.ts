import { computeOvertime } from './work-planning-math';
import { overnightDayStart } from './work-zone.service';
import { reconcileEvidence } from './utilization-math';
import {
  addMonthsLabel,
  nextWorkDayBoundary,
  zoneDayKey,
  zoneWorkDayKey,
  zonedDayBounds,
} from './work-zone';

/*
 * Day boundaries in the effective zone (WP-15.S2 residual 6). Every figure is
 * hand-calculated from the zone rules written beside it.
 */
const utc = (iso: string) => Date.parse(iso);
const NY = 'America/New_York';
const DUBAI = 'Asia/Dubai';

const entry = (start: string, end: string) => ({
  id: 't1',
  date: new Date(start.slice(0, 10) + 'T00:00:00.000Z'),
  startTime: new Date(start),
  endTime: new Date(end),
  minutes: (utc(end) - utc(start)) / 60_000,
  billable: false,
  projectId: 'p1',
});

describe('zone day keys', () => {
  it('names the wall-clock date, not the UTC date', () => {
    // 21:00Z on 10 March is 01:00 on 11 March in Dubai (UTC+4, no daylight saving).
    expect(zoneDayKey(utc('2026-03-10T21:00:00Z'), DUBAI)).toBe('2026-03-11');
    expect(zoneDayKey(utc('2026-03-10T21:00:00Z'), 'UTC')).toBe('2026-03-10');
  });

  it('has 23-hour and 25-hour days on the clock changes', () => {
    // New York springs forward 2026-03-08 (00:00 EST = 05:00Z to 00:00 EDT = 04:00Z).
    const spring = zonedDayBounds('2026-03-08', NY);
    expect(spring.start).toBe(utc('2026-03-08T05:00:00Z'));
    expect((spring.end - spring.start) / 3_600_000).toBe(23);
    // It falls back 2026-11-01 (00:00 EDT = 04:00Z to 00:00 EST = 05:00Z).
    const fall = zonedDayBounds('2026-11-01', NY);
    expect(fall.start).toBe(utc('2026-11-01T04:00:00Z'));
    expect((fall.end - fall.start) / 3_600_000).toBe(25);
  });

  it('moves a month label without drifting off the 31st', () => {
    expect(addMonthsLabel('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsLabel('2026-01-31', 2)).toBe('2026-03-31');
    expect(addMonthsLabel('2024-02-29', 12)).toBe('2025-02-28');
    expect(addMonthsLabel('2024-02-29', 48)).toBe('2028-02-29');
  });
});

describe('an overnight shift (22:00-06:00 Dubai, 10 -> 11 March 2026)', () => {
  // 18:00Z on the 10th to 02:00Z on the 11th: 480 minutes.
  const shift = entry('2026-03-10T18:00:00Z', '2026-03-11T02:00:00Z');
  const from = new Date('2026-03-10T00:00:00Z');
  const to = new Date('2026-03-12T00:00:00Z');

  it('splits 360/120 across the UTC days that never existed on the clock', () => {
    const r = reconcileEvidence({
      from,
      to,
      timesheet: [shift],
      contributions: [],
    });
    expect(r.byDay).toEqual({ '2026-03-10': 360, '2026-03-11': 120 });
  });

  it('splits 120/360 at local midnight when the day starts at midnight', () => {
    const r = reconcileEvidence({
      from,
      to,
      timesheet: [shift],
      contributions: [],
      timeZone: DUBAI,
    });
    expect(r.byDay).toEqual({ '2026-03-10': 120, '2026-03-11': 360 });
  });

  it('is one 480-minute work day when the day starts at the shift end (06:00)', () => {
    const r = reconcileEvidence({
      from,
      to,
      timesheet: [shift],
      contributions: [],
      timeZone: DUBAI,
      dayStartMinutes: 360,
    });
    expect(r.byDay).toEqual({ '2026-03-10': 480 });
  });

  it('is therefore no overtime on a 480-minute day, where a midnight cut invents some', () => {
    const net = { '2026-03-10': 480 };
    const cutAtMidnight = reconcileEvidence({
      from,
      to,
      timesheet: [shift],
      contributions: [],
      timeZone: DUBAI,
    });
    // 11 March has no capacity, so 360 minutes read as off-schedule overtime.
    expect(
      computeOvertime({
        recognisedByDay: cutAtMidnight.byDay,
        netByDay: net,
        netCapacityMinutes: 480,
      }).overtimeMinutes,
    ).toBe(360);
    const cutAtShiftEnd = reconcileEvidence({
      from,
      to,
      timesheet: [shift],
      contributions: [],
      timeZone: DUBAI,
      dayStartMinutes: 360,
    });
    expect(
      computeOvertime({
        recognisedByDay: cutAtShiftEnd.byDay,
        netByDay: net,
        netCapacityMinutes: 480,
      }).overtimeMinutes,
    ).toBe(0);
  });

  it('finds the work-day start from the schedule rows', () => {
    const view = {
      standardStartTime: '22:00',
      standardEndTime: '06:00',
      days: [],
    } as never;
    expect(overnightDayStart(view)).toBe(360);
    expect(
      overnightDayStart({
        standardStartTime: '09:00',
        standardEndTime: '17:00',
        days: [],
      } as never),
    ).toBe(0);
    expect(overnightDayStart(null)).toBe(0);
  });
});

describe('a daylight-saving transition day (New York, 7 -> 8 March 2026)', () => {
  // 22:00 EST on the 7th is 03:00Z; 06:00 EDT on the 8th is 10:00Z. The clock lost an
  // hour at 02:00, so the 8-hour wall-clock shift is 7 real hours = 420 minutes.
  const shift = entry('2026-03-08T03:00:00Z', '2026-03-08T10:00:00Z');
  const from = new Date('2026-03-07T00:00:00Z');
  const to = new Date('2026-03-10T00:00:00Z');

  it('cuts at the real local midnight (05:00Z): 120 minutes, then 300', () => {
    const r = reconcileEvidence({
      from,
      to,
      timesheet: [shift],
      contributions: [],
      timeZone: NY,
    });
    // 03:00Z-05:00Z = 120 on the 7th; 05:00Z-10:00Z = 300 on the 8th.
    expect(r.byDay).toEqual({ '2026-03-07': 120, '2026-03-08': 300 });
    expect(r.recognisedMinutes).toBe(420);
  });

  it('keeps all 420 real minutes on the shift day when the day starts at 06:00', () => {
    const r = reconcileEvidence({
      from,
      to,
      timesheet: [shift],
      contributions: [],
      timeZone: NY,
      dayStartMinutes: 360,
    });
    expect(r.byDay).toEqual({ '2026-03-07': 420 });
  });

  it('finds the 06:00 boundary on the 25-hour fall-back day too', () => {
    // 06:00 EST on 1 Nov 2026 is 11:00Z (the clock repeated 01:00-02:00 before it).
    expect(nextWorkDayBoundary(utc('2026-11-01T03:00:00Z'), NY, 360)).toBe(
      utc('2026-11-01T11:00:00Z'),
    );
    expect(zoneWorkDayKey(utc('2026-11-01T10:59:00Z'), NY, 360)).toBe(
      '2026-10-31',
    );
    expect(zoneWorkDayKey(utc('2026-11-01T11:00:00Z'), NY, 360)).toBe(
      '2026-11-01',
    );
  });
});
