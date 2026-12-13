import {
  addDays,
  daysBetween,
  describeDay,
  findConflict,
  firstOverlap,
  shiftWindow,
  windowsOverlap,
} from './work-roster-rules';
import {
  expectationOn,
  netCapacity,
  type PersonSchedule,
  type RosterDay,
  type RosterShift,
  type ScheduleView,
} from './work-schedule-capacity';

const shift = (over: Partial<RosterShift> = {}): RosterShift => ({
  id: 'sh-day',
  code: 'DAY',
  name: 'Day',
  startTime: '09:00',
  endTime: '17:00',
  breakMinutes: 0,
  expectedHours: 8,
  timezone: 'UTC',
  ...over,
});

const view = (over: Partial<ScheduleView> = {}): ScheduleView => ({
  id: 's1',
  name: 'Pattern',
  timezone: 'UTC',
  isDefault: false,
  businessUnitId: null,
  organizationId: null,
  weeklyWorkDays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
  standardStartTime: '09:00',
  standardEndTime: '17:00',
  standardHoursPerWeek: null,
  effectiveStartDate: null,
  effectiveEndDate: null,
  days: [],
  ...over,
});

const rostered = (
  day: string,
  s: RosterShift | null,
  over: Partial<RosterDay> = {},
): RosterDay => ({
  day,
  isOff: s === null,
  source: 'MANUAL',
  shift: s,
  ...over,
});

describe('shiftWindow', () => {
  it('reads a day shift on the same date', () => {
    const w = shiftWindow('2026-12-14', shift())!;
    expect(w.start.toISOString()).toBe('2026-12-14T09:00:00.000Z');
    expect(w.end.toISOString()).toBe('2026-12-14T17:00:00.000Z');
  });

  it('ends an overnight shift the next morning', () => {
    const w = shiftWindow(
      '2026-12-14',
      shift({ startTime: '22:00', endTime: '06:00' }),
    )!;
    expect(w.end.toISOString()).toBe('2026-12-15T06:00:00.000Z');
  });

  it("reads the window in the shift template's zone, not the server's", () => {
    // 22:00-06:00 in Karachi (UTC+5) is 17:00-01:00 UTC.
    const w = shiftWindow(
      '2026-12-14',
      shift({ startTime: '22:00', endTime: '06:00', timezone: 'Asia/Karachi' }),
    )!;
    expect(w.start.toISOString()).toBe('2026-12-14T17:00:00.000Z');
    expect(w.end.toISOString()).toBe('2026-12-15T01:00:00.000Z');
  });

  it('keeps the clock times across a DST change inside the span', () => {
    // New York leaves DST on 2026-11-01: 22:00 EDT = 02:00Z, 06:00 EST = 11:00Z, a
    // 9 hour span on the wall clock that took 9 real hours.
    const w = shiftWindow(
      '2026-10-31',
      shift({
        startTime: '22:00',
        endTime: '06:00',
        timezone: 'America/New_York',
      }),
    )!;
    expect(w.start.toISOString()).toBe('2026-11-01T02:00:00.000Z');
    expect(w.end.toISOString()).toBe('2026-11-01T11:00:00.000Z');
  });

  it('is null for an unreadable time or zone rather than guessing', () => {
    expect(shiftWindow('2026-12-14', shift({ startTime: 'late' }))).toBeNull();
    expect(
      shiftWindow('2026-12-14', shift({ timezone: 'Mars/Base' })),
    ).toBeNull();
  });
});

describe('overlap', () => {
  const day = (d: string, s: Partial<RosterShift>) => shiftWindow(d, shift(s))!;

  it('treats back-to-back shifts as not overlapping', () => {
    const a = day('2026-12-14', { startTime: '06:00', endTime: '14:00' });
    const b = day('2026-12-14', { startTime: '14:00', endTime: '22:00' });
    expect(windowsOverlap(a, b)).toBe(false);
  });

  it('catches an overnight shift spilling into the next day', () => {
    const night = day('2026-12-14', { startTime: '22:00', endTime: '06:00' });
    const morning = day('2026-12-15', { startTime: '05:00', endTime: '13:00' });
    expect(windowsOverlap(night, morning)).toBe(true);
    const later = day('2026-12-15', { startTime: '06:00', endTime: '14:00' });
    expect(windowsOverlap(night, later)).toBe(false);
  });

  it('finds the neighbour a candidate collides with', () => {
    const candidate = day('2026-12-15', {
      startTime: '05:00',
      endTime: '13:00',
    });
    const hit = firstOverlap(candidate, [
      {
        day: '2026-12-14',
        window: day('2026-12-14', { startTime: '22:00', endTime: '06:00' }),
      },
      { day: '2026-12-16', window: null },
    ]);
    expect(hit?.day).toBe('2026-12-14');
  });

  it('judges a set of changes as a whole, not one against the old neighbour', () => {
    const windows = new Map([
      [
        '2026-12-14',
        day('2026-12-14', { startTime: '22:00', endTime: '06:00' }),
      ],
      [
        '2026-12-15',
        day('2026-12-15', { startTime: '05:00', endTime: '13:00' }),
      ],
      ['2026-12-16', null],
    ]);
    expect(findConflict(windows, ['2026-12-15'])).toEqual({
      day: '2026-12-15',
      against: '2026-12-14',
    });
    windows.set('2026-12-14', null);
    expect(findConflict(windows, ['2026-12-15'])).toBeNull();
  });

  it('keeps a window an hour long across the clock-change night', () => {
    // 01:30-03:30 local on the spring-forward night in New York is only one real hour.
    const w = shiftWindow(
      '2026-03-08',
      shift({
        startTime: '01:30',
        endTime: '03:30',
        timezone: 'America/New_York',
      }),
    )!;
    expect(w.end.getTime() - w.start.getTime()).toBeLessThanOrEqual(
      2 * 3_600_000,
    );
  });
});

describe('dates', () => {
  it('moves across a month end and lists inclusive ranges', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(daysBetween('2026-12-30', '2027-01-02')).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
  });
});

describe('a roster day beats the pattern', () => {
  it('gives the rostered shift its own minutes on a day the pattern works', () => {
    const s = {
      ...view(),
      rosterDay: rostered(
        '2026-12-14',
        shift({ expectedHours: 4, endTime: '13:00' }),
      ),
    };
    expect(expectationOn(s, '2026-12-14')).toEqual({
      working: true,
      minutes: 240,
      basis: 'SHIFT',
    });
  });

  it('gives an off entry no minutes even on a pattern working day', () => {
    const s = { ...view(), rosterDay: rostered('2026-12-14', null) };
    expect(expectationOn(s, '2026-12-14')).toEqual({
      working: false,
      minutes: 0,
      basis: null,
    });
  });

  it('works a weekend day the roster assigns', () => {
    // 2026-12-19 is a Saturday.
    const s = { ...view(), rosterDay: rostered('2026-12-19', shift()) };
    expect(expectationOn(s, '2026-12-19').working).toBe(true);
    expect(expectationOn(view(), '2026-12-19').working).toBe(false);
  });

  it('ignores a roster day that belongs to another date', () => {
    const s = { ...view(), rosterDay: rostered('2026-12-15', null) };
    expect(expectationOn(s, '2026-12-14').working).toBe(true);
  });

  it('describes the source and the shift of a swapped day', () => {
    const s = {
      ...view(),
      rosterDay: rostered('2026-12-14', shift({ code: 'EVE' }), {
        source: 'SWAP',
      }),
    };
    expect(describeDay(s, '2026-12-14')).toMatchObject({
      working: true,
      source: 'SWAP',
      shiftCode: 'EVE',
      minutes: 480,
    });
  });

  it('describes an off entry as rostered off, and an empty person as nothing', () => {
    const off = describeDay(
      { ...view(), rosterDay: rostered('2026-12-14', null) },
      '2026-12-14',
    );
    expect(off).toMatchObject({
      working: false,
      rosteredOff: true,
      source: 'MANUAL',
    });
    expect(describeDay(null, '2026-12-14').working).toBe(false);
  });
});

describe('net capacity follows the roster', () => {
  const noCalendar = { leave: new Map(), holidays: new Map() };
  const week = { from: new Date('2026-12-14'), to: new Date('2026-12-21') };
  const personWith = (roster: Record<string, RosterDay>): PersonSchedule => ({
    scheduleOn: (day) => ({
      ...view(),
      ...(roster[day] ? { rosterDay: roster[day] } : {}),
    }),
    hasSchedule: true,
  });

  it('is the pattern week with no roster', () => {
    const net = netCapacity({
      ...week,
      employeeId: 'e1',
      schedule: personWith({}),
      calendar: noCalendar,
    });
    expect(net.scheduledMinutes).toBe(5 * 480);
    // The pattern names no hours, so its 8 hours are derived from start and end.
    expect(net.basis).toBe('PARTLY_ASSUMED');
  });

  it('exchanging two shifts changes each person by exactly the difference', () => {
    // Monday: A works DAY (8h), B works SHORT (4h). After the swap A has 4h, B has 8h.
    const short = shift({
      id: 'sh-short',
      code: 'SHORT',
      expectedHours: 4,
      endTime: '13:00',
    });
    const a = netCapacity({
      ...week,
      employeeId: 'a',
      schedule: personWith({
        '2026-12-14': rostered('2026-12-14', short, { source: 'SWAP' }),
      }),
      calendar: noCalendar,
    });
    const b = netCapacity({
      ...week,
      employeeId: 'b',
      schedule: personWith({
        '2026-12-14': rostered('2026-12-14', shift(), { source: 'SWAP' }),
      }),
      calendar: noCalendar,
    });
    expect(a.netMinutes).toBe(4 * 480 + 240);
    expect(b.netMinutes).toBe(5 * 480);
  });

  it('drops a pattern working day marked off and adds a weekend shift', () => {
    const net = netCapacity({
      ...week,
      employeeId: 'e1',
      schedule: personWith({
        '2026-12-15': rostered('2026-12-15', null),
        '2026-12-19': rostered('2026-12-19', shift({ expectedHours: 6 })),
      }),
      calendar: noCalendar,
    });
    expect(net.scheduledMinutes).toBe(4 * 480 + 360);
    expect(net.scheduledDays).toBe(5);
  });
});
