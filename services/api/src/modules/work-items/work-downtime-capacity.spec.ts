import { downtimeCapacityMinutes } from './work-downtime-capacity';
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
