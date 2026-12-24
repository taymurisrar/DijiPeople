import {
  capacityNetOfDowntime,
  downtimeCapacityMinutes,
} from './work-downtime-capacity';
import type { CalendarFacts } from './work-calendar';
import {
  netCapacity,
  type PersonSchedule,
  type ScheduleView,
} from './work-schedule-capacity';

/*
 * WP-38.S3. Hand-calculated: the schedule is Monday to Friday 09:00-17:00 UTC with a
 * 30 minute break, so a working day is 450 minutes expected, inside a 480 minute window.
 * 2026-11-30 is a Monday.
 */
const schedule: ScheduleView = {
  id: 's1',
  name: 'Day shift',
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
  days: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'].map((d) => ({
    dayOfWeek: d as ScheduleView['days'][number]['dayOfWeek'],
    isWorkingDay: true,
    startTime: '09:00',
    endTime: '17:00',
    breakMinutes: 30,
    expectedHours: 7.5,
    rotationWeek: null,
    shift: null,
  })),
};
const person: PersonSchedule = {
  scheduleOn: () => schedule,
  hasSchedule: true,
};
const noCalendar: CalendarFacts = { leave: new Map(), holidays: new Map() };
const week = { from: new Date('2026-11-30'), to: new Date('2026-12-07') };
const at = (day: string, hhmm: string) => Date.parse(`${day}T${hhmm}:00.000Z`);
const run = (
  intervals: Array<{ start: number; end: number }>,
  calendar: CalendarFacts = noCalendar,
  p: PersonSchedule | undefined = person,
) =>
  downtimeCapacityMinutes({
    ...week,
    employeeId: 'e',
    schedule: p,
    calendar,
    intervals,
  });

describe('downtimeCapacityMinutes', () => {
  it('removes the working minutes an outage covers: 10:00-12:30 is 150', () => {
    expect(
      run([
        { start: at('2026-11-30', '10:00'), end: at('2026-11-30', '12:30') },
      ]),
    ).toEqual({ minutes: 150, byDay: { '2026-11-30': 150 } });
  });

  it('clips an outage to the working window: 07:00-10:00 costs only 09:00-10:00', () => {
    expect(
      run([
        { start: at('2026-11-30', '07:00'), end: at('2026-11-30', '10:00') },
      ]).minutes,
    ).toBe(60);
  });

  it('reconciles overlapping outages by union, never by sum', () => {
    // 10:00-12:00 and 11:00-13:00 cover 10:00-13:00 = 180, not 120 + 120.
    expect(
      run([
        { start: at('2026-11-30', '10:00'), end: at('2026-11-30', '12:00') },
        { start: at('2026-11-30', '11:00'), end: at('2026-11-30', '13:00') },
      ]).minutes,
    ).toBe(180);
    // The same outage entered twice removes the same minutes once.
    expect(
      run([
        { start: at('2026-11-30', '10:00'), end: at('2026-11-30', '12:00') },
        { start: at('2026-11-30', '10:00'), end: at('2026-11-30', '12:00') },
      ]).minutes,
    ).toBe(120);
  });

  it('never removes more than the day expects: a full-day outage costs 450, not 480', () => {
    expect(
      run([
        { start: at('2026-11-30', '00:00'), end: at('2026-12-01', '00:00') },
      ]).minutes,
    ).toBe(450);
  });

  it('removes nothing from a weekend, a holiday or approved leave', () => {
    // Saturday 2026-12-05.
    expect(
      run([
        { start: at('2026-12-05', '09:00'), end: at('2026-12-05', '17:00') },
      ]).minutes,
    ).toBe(0);
    const holiday: CalendarFacts = {
      leave: new Map(),
      holidays: new Map([['e', [new Date('2026-11-30')]]]),
    };
    expect(
      run(
        [{ start: at('2026-11-30', '09:00'), end: at('2026-11-30', '17:00') }],
        holiday,
      ).minutes,
    ).toBe(0);
    const leave: CalendarFacts = {
      leave: new Map([
        [
          'e',
          [
            {
              startDate: new Date('2026-11-30'),
              endDate: new Date('2026-12-01'),
            },
          ],
        ],
      ]) as CalendarFacts['leave'],
      holidays: new Map(),
    };
    expect(
      run(
        [{ start: at('2026-11-30', '09:00'), end: at('2026-12-01', '17:00') }],
        leave,
      ).minutes,
    ).toBe(0);
  });

  it('caps a day with a half-day holiday at the half that is left: 225', () => {
    const half: CalendarFacts = {
      leave: new Map(),
      holidays: new Map(),
      halfDays: new Map([['e', [new Date('2026-11-30')]]]),
    };
    expect(
      run(
        [{ start: at('2026-11-30', '09:00'), end: at('2026-11-30', '17:00') }],
        half,
      ).minutes,
    ).toBe(225);
  });

  it('adds days up: Monday 120 and Wednesday 60 are 180', () => {
    const r = run([
      { start: at('2026-11-30', '13:00'), end: at('2026-11-30', '15:00') },
      { start: at('2026-12-02', '09:00'), end: at('2026-12-02', '10:00') },
    ]);
    expect(r.minutes).toBe(180);
    expect(r.byDay).toEqual({ '2026-11-30': 120, '2026-12-02': 60 });
  });

  it('falls back to the plain 09:00-17:00 weekday when no schedule applies', () => {
    expect(
      run(
        [{ start: at('2026-11-30', '08:00'), end: at('2026-11-30', '10:00') }],
        noCalendar,
        { scheduleOn: () => null, hasSchedule: false },
      ).minutes,
    ).toBe(60);
  });

  it('shrinks net capacity by exactly its figure and leaves the rest alone', () => {
    const net = netCapacity({
      ...week,
      employeeId: 'e',
      schedule: person,
      calendar: noCalendar,
    });
    expect(net.netMinutes).toBe(5 * 450);
    const removed = run([
      { start: at('2026-11-30', '10:00'), end: at('2026-11-30', '12:30') },
    ]).minutes;
    expect(net.netMinutes - removed).toBe(2250 - 150);
  });
});

/*
 * WP-38.S3 owner decision A: one shared capacity function. These are the hand-calculated
 * reconciliation fixtures the planner, workload and utilization all rely on.
 */
describe('capacityNetOfDowntime (the one shared formula)', () => {
  const outage = [
    // 10:00-12:00 and 11:00-14:00 overlap: the union is 10:00-14:00 = 240 minutes.
    { start: at('2026-11-30', '10:00'), end: at('2026-11-30', '12:00') },
    { start: at('2026-11-30', '11:00'), end: at('2026-11-30', '14:00') },
  ];
  const shared = (intervals: Array<{ start: number; end: number }>) =>
    capacityNetOfDowntime({
      ...week,
      employeeId: 'e',
      schedule: person,
      calendar: noCalendar,
      intervals,
    });

  it('without an outage capacity IS the net schedule capacity: 5 x 450 = 2250', () => {
    const r = shared([]);
    expect(r.net.netMinutes).toBe(2250);
    expect(r.capacityMinutes).toBe(2250);
    expect(r.capacityByDay['2026-11-30']).toBe(450);
  });

  it('with a 240 minute union outage capacity is 2250 - 240 = 2010, day by day too', () => {
    const r = shared(outage);
    expect(r.downtime.minutes).toBe(240);
    expect(r.capacityMinutes).toBe(2010);
    expect(r.capacityByDay['2026-11-30']).toBe(210);
    expect(r.capacityByDay['2026-12-01']).toBe(450);
    // The per-day figures add up to the headline: no second formula can drift.
    expect(Object.values(r.capacityByDay).reduce((a, b) => a + b, 0)).toBe(
      r.capacityMinutes,
    );
  });

  it('the planner reads the same figure the utilization read does (reconciled)', () => {
    const planner = shared(outage).capacityMinutes;
    const utilization = Math.max(
      0,
      netCapacity({
        ...week,
        employeeId: 'e',
        schedule: person,
        calendar: noCalendar,
      }).netMinutes -
        downtimeCapacityMinutes({
          ...week,
          employeeId: 'e',
          schedule: person,
          calendar: noCalendar,
          intervals: outage,
        }).minutes,
    );
    expect(planner).toBe(utilization);
  });
});

describe('the day boundary follows the schedule zone, then the tenant zone', () => {
  const day = (from: string, to: string) => ({
    from: new Date(from),
    to: new Date(to),
  });
  it('no schedule: the standard day sits in the TENANT zone (Karachi, UTC+5: 04:00Z-12:00Z)', () => {
    const intervals = [
      { start: at('2026-11-30', '04:00'), end: at('2026-11-30', '06:00') },
    ];
    const base = {
      ...day('2026-11-30', '2026-12-01'),
      employeeId: 'e',
      schedule: undefined,
      calendar: noCalendar,
      intervals,
    };
    expect(
      downtimeCapacityMinutes({ ...base, fallbackTimezone: 'Asia/Karachi' })
        .minutes,
    ).toBe(120);
    // Only with no tenant zone either does it fall back to UTC, where 04:00-06:00
    // is outside the 09:00-17:00 window and removes nothing.
    expect(downtimeCapacityMinutes(base).minutes).toBe(0);
  });

  it('across a DST change the same local window moves in UTC (New York 2026-03-09 is EDT, UTC-4)', () => {
    const base = {
      ...day('2026-03-09', '2026-03-10'),
      employeeId: 'e',
      schedule: undefined,
      calendar: noCalendar,
      fallbackTimezone: 'America/New_York',
    };
    // 09:00-17:00 EDT = 13:00Z-21:00Z. An outage 13:00Z-15:00Z removes 120.
    expect(
      downtimeCapacityMinutes({
        ...base,
        intervals: [
          { start: at('2026-03-09', '13:00'), end: at('2026-03-09', '15:00') },
        ],
      }).minutes,
    ).toBe(120);
    // 2026-03-02 is still EST (UTC-5): the window is 14:00Z-22:00Z, so 13:00Z-15:00Z is 60.
    expect(
      downtimeCapacityMinutes({
        ...base,
        ...day('2026-03-02', '2026-03-03'),
        intervals: [
          { start: at('2026-03-02', '13:00'), end: at('2026-03-02', '15:00') },
        ],
      }).minutes,
    ).toBe(60);
  });

  it('an overnight shift keeps its outage on the day the shift STARTED', () => {
    const overnight: ScheduleView = {
      ...schedule,
      days: schedule.days.map((d) => ({
        ...d,
        startTime: '22:00',
        endTime: '06:00',
        breakMinutes: 0,
        expectedHours: 8,
      })),
      standardStartTime: '22:00',
      standardEndTime: '06:00',
    };
    const r = downtimeCapacityMinutes({
      ...week,
      employeeId: 'e',
      schedule: { scheduleOn: () => overnight, hasSchedule: true },
      calendar: noCalendar,
      // 23:00 Monday to 02:00 Tuesday sits inside Monday's 22:00-06:00 shift.
      intervals: [
        { start: at('2026-11-30', '23:00'), end: at('2026-12-01', '02:00') },
      ],
    });
    expect(r.minutes).toBe(180);
    expect(r.byDay['2026-11-30']).toBe(180);
    expect(r.byDay['2026-12-01']).toBeUndefined();
  });
});
