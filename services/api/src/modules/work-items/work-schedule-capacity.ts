import type { Prisma, WorkWeekday } from '@prisma/client';

import type { PrismaService } from '../../common/prisma/prisma.service';
import {
  selectWorkSchedule,
  type EmployeeHierarchy,
} from '../attendance/work-configuration-hierarchy';
import { dayKey } from './work-item-capacity';
import {
  isDayOff,
  isHalfDayHoliday,
  type CalendarFacts,
} from './work-calendar';

/*
 * DP-MASTER WP-09.S1. What a person is SCHEDULED to work, day by day, from the
 * schedule that actually applies to them, instead of "Monday to Friday, 8 hours".
 *
 * Nothing here invents a second scheduling model. The schedule a person follows is
 * chosen by the attendance module's own precedence (work-configuration-hierarchy:
 * dated assignment, employee, team, department, business unit, organisation,
 * tenant default), and a day's minutes follow the attendance engine's rule: the
 * shift's expected hours, else the schedule day's expected hours. Where a working
 * day names neither, the minutes come from its start and end less the break, and
 * only as a last resort from the standard 8 hours - and the answer says which, so a
 * planner can tell a measured figure from an assumed one.
 */

const DAY = 86_400_000;
const WEEKDAYS: WorkWeekday[] = [
  'SUNDAY',
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
];
const STANDARD_DAY_MINUTES = 8 * 60;

export type ScheduleDayRow = {
  dayOfWeek: WorkWeekday;
  isWorkingDay: boolean;
  startTime: string | null;
  endTime: string | null;
  breakMinutes: number;
  expectedHours: number | null;
  rotationWeek: number | null;
  shift: {
    expectedHours: number;
    startTime: string;
    endTime: string;
    breakMinutes: number;
    isActive: boolean;
    status: string;
    /** Identity and zone, carried for the roster (WP-09.S3); capacity ignores them. */
    id?: string;
    code?: string;
    name?: string;
    timezone?: string;
  } | null;
};

/** A shift as the roster reads it: the template's own window, in the template's own zone. */
export type RosterShift = {
  id: string;
  code: string;
  name: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  expectedHours: number;
  timezone: string;
};

/**
 * One person-day the roster has decided, overriding the schedule pattern
 * (WP-09.S3): either a named shift or a day off the pattern would have worked.
 */
export type RosterDay = {
  day: string;
  isOff: boolean;
  source: 'MANUAL' | 'SWAP' | 'OPEN_SHIFT';
  shift: RosterShift | null;
};

/** Where loading facts may read from: the client itself, or inside a transaction. */
export type DbClient = PrismaService | Prisma.TransactionClient;

export type ScheduleView = {
  id: string;
  name: string;
  /** The schedule's own IANA zone, where the loader supplied it. */
  timezone?: string;
  isDefault: boolean;
  businessUnitId: string | null;
  organizationId: string | null;
  weeklyWorkDays: WorkWeekday[];
  standardStartTime: string;
  standardEndTime: string;
  standardHoursPerWeek: number | null;
  effectiveStartDate: Date | null;
  effectiveEndDate: Date | null;
  days: ScheduleDayRow[];
  /**
   * Set on the copy handed back for a day reached through a dated assignment: the
   * assignment's start, the rotation anchor when the schedule has no start of its own.
   */
  assignmentFrom?: Date | null;
  /**
   * Set on the copy handed back for a day the roster has decided: expectationOn
   * prefers it to the pattern, so everything reading a person's day through the
   * schedule (capacity, who owes a daily update, duty assignment) follows the roster.
   */
  rosterDay?: RosterDay;
};

/** How trustworthy one day's minutes are, weakest last. */
export type MinutesBasis =
  | 'SHIFT'
  | 'SCHEDULE_DAY'
  | 'DERIVED_FROM_HOURS'
  | 'ASSUMED_STANDARD_DAY';

export type DayExpectation = {
  working: boolean;
  minutes: number;
  basis: MinutesBasis | null;
};

function clockMinutes(value: string | null | undefined): number | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(value ?? '');
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function spanMinutes(
  start: string | null,
  end: string | null,
  breakMinutes: number,
): number | null {
  const a = clockMinutes(start);
  const b = clockMinutes(end);
  if (a === null || b === null) return null;
  // An overnight shift ends the next morning.
  const raw = b > a ? b - a : b + 24 * 60 - a;
  const net = raw - Math.max(0, breakMinutes);
  return net > 0 ? net : null;
}

/**
 * Rotation weeks with no better anchor count from this Monday (2000-01-03), so a
 * schedule that names neither an effective start nor was reached through a dated
 * assignment still rotates deterministically rather than by whatever day it is run.
 */
export const ROTATION_EPOCH = Date.UTC(2000, 0, 3);

/** Length of the rotation: the largest rotationWeek any row names; 1 = no rotation. */
export function rotationCycleLength(
  days: ReadonlyArray<{ rotationWeek: number | null }>,
): number {
  let max = 1;
  for (const d of days) {
    if (d.rotationWeek !== null && d.rotationWeek > max) max = d.rotationWeek;
  }
  return max;
}

/**
 * Which rotation week (1-based) a calendar day falls in. Weeks are whole 7-day
 * blocks counted from the anchor day itself - an anchor in mid-week starts a week
 * on that weekday - so day anchor..anchor+6 is week 1, the next seven week 2, and
 * the cycle then repeats. Days before the anchor continue the cycle backwards.
 */
export function rotationWeekOn(
  day: string,
  anchor: Date | null,
  cycle: number,
): number {
  if (cycle <= 1) return 1;
  const at = new Date(`${day}T00:00:00.000Z`).getTime();
  const from = anchor
    ? Date.UTC(
        anchor.getUTCFullYear(),
        anchor.getUTCMonth(),
        anchor.getUTCDate(),
      )
    : ROTATION_EPOCH;
  const weeks = Math.floor((at - from) / (7 * DAY));
  return (((weeks % cycle) + cycle) % cycle) + 1;
}

/** The schedule row that applies on a day, honouring rotation weeks; undefined when none does. */
export function scheduleRowOn(
  schedule: ScheduleView,
  day: string,
  anchor: Date | null = null,
): ScheduleDayRow | undefined {
  const weekday = WEEKDAYS[new Date(`${day}T00:00:00.000Z`).getUTCDay()];
  const week = rotationWeekOn(
    day,
    schedule.effectiveStartDate ?? anchor ?? schedule.assignmentFrom ?? null,
    rotationCycleLength(schedule.days),
  );
  const sameDay = schedule.days.filter((d) => d.dayOfWeek === weekday);
  return (
    sameDay.find((d) => d.rotationWeek === week) ??
    sameDay.find((d) => d.rotationWeek === null)
  );
}

/** A roster shift's minutes: its expected hours, else its window less the break, else a standard day. */
export function rosterShiftMinutes(shift: RosterShift): number {
  if (shift.expectedHours > 0) return Math.round(shift.expectedHours * 60);
  return (
    spanMinutes(shift.startTime, shift.endTime, shift.breakMinutes) ??
    STANDARD_DAY_MINUTES
  );
}

/**
 * What one schedule expects of a person on one calendar day (YYYY-MM-DD).
 *
 * `anchor` is the date the rotation counts from when the schedule has no effective
 * start of its own: normally the start of the dated assignment that put the person
 * on it. A row with no rotationWeek applies to every week; a row for another week
 * does not apply; a weekday with no applicable row falls back to weeklyWorkDays.
 */
export function expectationOn(
  schedule: ScheduleView,
  day: string,
  anchor: Date | null = null,
): DayExpectation {
  // A day the roster decided beats the pattern (WP-09.S3): a swapped or claimed
  // shift gives that shift's minutes, an off entry gives none even on a pattern
  // working day. The basis stays a schedule basis - the roster is part of it.
  if (schedule.rosterDay?.day === day) {
    const roster = schedule.rosterDay;
    if (roster.isOff || !roster.shift) {
      return { working: false, minutes: 0, basis: null };
    }
    return {
      working: true,
      minutes: rosterShiftMinutes(roster.shift),
      basis: 'SHIFT',
    };
  }
  const weekday = WEEKDAYS[new Date(`${day}T00:00:00.000Z`).getUTCDay()];
  const row = scheduleRowOn(schedule, day, anchor);
  const working = row
    ? row.isWorkingDay
    : schedule.weeklyWorkDays.includes(weekday);
  if (!working) return { working: false, minutes: 0, basis: null };

  // A retired shift is no shift, as the attendance engine treats it.
  const shift =
    row?.shift?.isActive && row.shift.status === 'ACTIVE' ? row.shift : null;
  if (shift?.expectedHours) {
    return {
      working: true,
      minutes: Math.round(shift.expectedHours * 60),
      basis: 'SHIFT',
    };
  }
  if (row?.expectedHours) {
    return {
      working: true,
      minutes: Math.round(row.expectedHours * 60),
      basis: 'SCHEDULE_DAY',
    };
  }
  const derived =
    spanMinutes(
      row?.startTime ?? shift?.startTime ?? schedule.standardStartTime,
      row?.endTime ?? shift?.endTime ?? schedule.standardEndTime,
      row?.breakMinutes ?? 0,
    ) ??
    (schedule.standardHoursPerWeek && schedule.weeklyWorkDays.length
      ? Math.round(
          (schedule.standardHoursPerWeek * 60) / schedule.weeklyWorkDays.length,
        )
      : null);
  if (derived) {
    return { working: true, minutes: derived, basis: 'DERIVED_FROM_HOURS' };
  }
  return {
    working: true,
    minutes: STANDARD_DAY_MINUTES,
    basis: 'ASSUMED_STANDARD_DAY',
  };
}

/** What stands in for a schedule when a person has a roster entry but no schedule at all. */
const ROSTER_ONLY_VIEW: ScheduleView = {
  id: 'roster',
  name: 'Roster',
  isDefault: false,
  businessUnitId: null,
  organizationId: null,
  weeklyWorkDays: [],
  standardStartTime: '09:00',
  standardEndTime: '17:00',
  standardHoursPerWeek: null,
  effectiveStartDate: null,
  effectiveEndDate: null,
  days: [],
};

export type PersonSchedule = {
  /** The schedule in force on each day, or null where none applies. */
  scheduleOn: (day: string) => ScheduleView | null;
  /** True when at least one day in the period had a schedule. */
  hasSchedule: boolean;
};

export type CapacityFacts = Map<string, PersonSchedule>;

type EmployeeRow = EmployeeHierarchy & {
  id: string;
  defaultWorkScheduleId: string | null;
  team: { defaultWorkScheduleId: string | null } | null;
  department: { defaultWorkScheduleId: string | null } | null;
};

function inWindow(
  schedule: { effectiveStartDate: Date | null; effectiveEndDate: Date | null },
  day: string,
): boolean {
  const at = new Date(`${day}T00:00:00.000Z`).getTime();
  if (schedule.effectiveStartDate && schedule.effectiveStartDate.getTime() > at)
    return false;
  if (schedule.effectiveEndDate && schedule.effectiveEndDate.getTime() < at)
    return false;
  return true;
}

/**
 * Loads every schedule fact for these people in one pass: three queries however
 * many people, never one per person per day.
 */
export async function loadScheduleFacts(
  prisma: DbClient,
  tenantId: string,
  employeeIds: string[],
  from: Date,
  to: Date,
): Promise<CapacityFacts> {
  const facts: CapacityFacts = new Map();
  if (!employeeIds.length) return facts;

  const fromDay = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()),
  );
  const [employees, assignments, schedules, rosterRows] = await Promise.all([
    prisma.employee.findMany({
      where: { tenantId, id: { in: employeeIds }, isDeleted: false },
      select: {
        id: true,
        organizationId: true,
        businessUnitId: true,
        departmentId: true,
        teamId: true,
        defaultWorkScheduleId: true,
        team: { select: { defaultWorkScheduleId: true } },
        department: { select: { defaultWorkScheduleId: true } },
      },
    }),
    prisma.employeeScheduleAssignment.findMany({
      where: {
        tenantId,
        employeeId: { in: employeeIds },
        isActive: true,
        effectiveFrom: { lt: to },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: from } }],
      },
      select: {
        employeeId: true,
        workScheduleId: true,
        effectiveFrom: true,
        effectiveTo: true,
      },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      take: 10_000,
    }),
    prisma.workSchedule.findMany({
      where: { tenantId, isActive: true, status: 'ACTIVE' },
      select: {
        id: true,
        name: true,
        timezone: true,
        isDefault: true,
        businessUnitId: true,
        organizationId: true,
        weeklyWorkDays: true,
        standardStartTime: true,
        standardEndTime: true,
        standardHoursPerWeek: true,
        effectiveStartDate: true,
        effectiveEndDate: true,
        days: {
          select: {
            dayOfWeek: true,
            isWorkingDay: true,
            startTime: true,
            endTime: true,
            breakMinutes: true,
            expectedHours: true,
            rotationWeek: true,
            shiftTemplate: {
              select: {
                id: true,
                code: true,
                name: true,
                timezone: true,
                expectedHours: true,
                startTime: true,
                endTime: true,
                breakMinutes: true,
                isActive: true,
                status: true,
              },
            },
          },
        },
      },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      take: 500,
    }),
    // What the roster decided for these people in the period (WP-09.S3).
    prisma.rosterEntry.findMany({
      where: {
        tenantId,
        employeeId: { in: employeeIds },
        forDate: { gte: fromDay, lt: to },
      },
      select: {
        employeeId: true,
        forDate: true,
        shiftTemplateId: true,
        isOff: true,
        source: true,
      },
      take: 50_000,
    }),
  ]);

  // Shift templates the roster names, in one more query and only when there are any.
  const rosterShiftIds = [
    ...new Set(
      rosterRows.flatMap((r) => (r.shiftTemplateId ? [r.shiftTemplateId] : [])),
    ),
  ];
  const rosterShifts = new Map<string, RosterShift>();
  if (rosterShiftIds.length) {
    const templates = await prisma.shiftTemplate.findMany({
      where: { tenantId, id: { in: rosterShiftIds } },
      select: {
        id: true,
        code: true,
        name: true,
        startTime: true,
        endTime: true,
        breakMinutes: true,
        expectedHours: true,
        timezone: true,
      },
    });
    for (const t of templates) {
      rosterShifts.set(t.id, {
        id: t.id,
        code: t.code,
        name: t.name,
        startTime: t.startTime,
        endTime: t.endTime,
        breakMinutes: t.breakMinutes,
        expectedHours: Number(t.expectedHours),
        timezone: t.timezone,
      });
    }
  }
  const rosterByEmployee = new Map<string, Map<string, RosterDay>>();
  for (const row of rosterRows) {
    const shift = row.shiftTemplateId
      ? (rosterShifts.get(row.shiftTemplateId) ?? null)
      : null;
    // An entry naming a shift that no longer exists says nothing usable; the
    // pattern applies rather than an invented day.
    if (!row.isOff && !shift) continue;
    const mine =
      rosterByEmployee.get(row.employeeId) ?? new Map<string, RosterDay>();
    const day = dayKey(row.forDate);
    mine.set(day, {
      day,
      isOff: row.isOff,
      source: row.source,
      shift: row.isOff ? null : shift,
    });
    rosterByEmployee.set(row.employeeId, mine);
  }

  const views = new Map<string, ScheduleView>(
    schedules.map((s) => [
      s.id,
      {
        id: s.id,
        name: s.name,
        timezone: s.timezone,
        isDefault: s.isDefault,
        businessUnitId: s.businessUnitId,
        organizationId: s.organizationId,
        weeklyWorkDays: s.weeklyWorkDays,
        standardStartTime: s.standardStartTime,
        standardEndTime: s.standardEndTime,
        standardHoursPerWeek:
          s.standardHoursPerWeek == null
            ? null
            : Number(s.standardHoursPerWeek),
        effectiveStartDate: s.effectiveStartDate,
        effectiveEndDate: s.effectiveEndDate,
        days: s.days.map((d) => ({
          dayOfWeek: d.dayOfWeek,
          isWorkingDay: d.isWorkingDay,
          startTime: d.startTime,
          endTime: d.endTime,
          breakMinutes: d.breakMinutes,
          expectedHours:
            d.expectedHours == null ? null : Number(d.expectedHours),
          rotationWeek: d.rotationWeek,
          shift: d.shiftTemplate
            ? {
                id: d.shiftTemplate.id,
                code: d.shiftTemplate.code,
                name: d.shiftTemplate.name,
                timezone: d.shiftTemplate.timezone,
                expectedHours: Number(d.shiftTemplate.expectedHours),
                startTime: d.shiftTemplate.startTime,
                endTime: d.shiftTemplate.endTime,
                breakMinutes: d.shiftTemplate.breakMinutes,
                isActive: d.shiftTemplate.isActive,
                status: d.shiftTemplate.status,
              }
            : null,
        })),
      },
    ]),
  );
  const list = [...views.values()];

  // The schedules usable on a day, shared by everyone (the window is a property of
  // the schedule), and the choice made for one combination of pointers, shared by
  // everyone with the same combination - so cost follows distinct setups, not heads.
  const usableByDay = new Map<string, ScheduleView[]>();
  const usableOn = (day: string) => {
    let usable = usableByDay.get(day);
    if (!usable) {
      usable = list.filter((s) => inWindow(s, day));
      usableByDay.set(day, usable);
    }
    return usable;
  };
  const chosen = new Map<string, ScheduleView | null>();

  for (const employee of employees as EmployeeRow[]) {
    const mine = assignments.filter((a) => a.employeeId === employee.id);
    const myRoster = rosterByEmployee.get(employee.id);
    let any = false;
    const scheduleOn = (day: string): ScheduleView | null => {
      const at = new Date(`${day}T00:00:00.000Z`).getTime();
      // A dated assignment is a deliberate statement about a period, and wins -
      // when the schedule it names is itself in force that day.
      let assignment: (typeof mine)[number] | null = null;
      for (const a of mine) {
        if (a.effectiveFrom.getTime() > at) continue;
        if (a.effectiveTo && a.effectiveTo.getTime() < at) continue;
        const view = views.get(a.workScheduleId);
        if (view && inWindow(view, day)) {
          assignment = a;
          break;
        }
      }
      // The precedence itself is the attendance module's, not restated here.
      const key = [
        day,
        assignment?.workScheduleId ?? '',
        employee.defaultWorkScheduleId ?? '',
        employee.team?.defaultWorkScheduleId ?? '',
        employee.department?.defaultWorkScheduleId ?? '',
        employee.businessUnitId ?? '',
        employee.organizationId ?? '',
      ].join('|');
      let schedule = chosen.get(key);
      if (schedule === undefined) {
        schedule =
          selectWorkSchedule({
            assignmentScheduleId: assignment?.workScheduleId,
            employeeScheduleId: employee.defaultWorkScheduleId,
            teamScheduleId: employee.team?.defaultWorkScheduleId,
            departmentScheduleId: employee.department?.defaultWorkScheduleId,
            hierarchy: employee,
            schedules: usableOn(day),
          })?.schedule ?? null;
        chosen.set(key, schedule);
      }
      const roster = myRoster?.get(day);
      if (!schedule && !roster) return null;
      any = true;
      // Reached through an assignment: its start anchors a rotation that has no
      // start of its own. The copy is made only then, so the shared view is untouched.
      const base: ScheduleView | null =
        schedule && assignment && assignment.workScheduleId === schedule.id
          ? { ...schedule, assignmentFrom: assignment.effectiveFrom }
          : schedule;
      // A roster day rides on a copy too: it is a fact about this person on this
      // day, never about the schedule everyone shares. A person with no schedule but
      // a roster entry gets the entry honoured against an empty pattern.
      return roster
        ? { ...(base ?? ROSTER_ONLY_VIEW), rosterDay: roster }
        : base;
    };
    facts.set(employee.id, {
      scheduleOn,
      get hasSchedule() {
        return any;
      },
    });
  }
  return facts;
}

export type NetCapacity = {
  /** Minutes the schedule says the person works in the period, before leave/holidays. */
  scheduledMinutes: number;
  leaveMinutes: number;
  holidayMinutes: number;
  netMinutes: number;
  leaveDays: number;
  holidayDays: number;
  /** Days in the period the person was scheduled to work. */
  scheduledDays: number;
  /**
   * SCHEDULE: every figure comes from a schedule. PARTLY_ASSUMED: some working days
   * named no hours, so a derived or standard figure was used. NO_SCHEDULE: nothing
   * applies to this person, so the plain Monday-to-Friday 8 hours is used and the
   * caller is told so.
   */
  basis: 'SCHEDULE' | 'PARTLY_ASSUMED' | 'NO_SCHEDULE';
  /**
   * Net minutes of each day the person was scheduled to work (YYYY-MM-DD), after
   * leave and holidays; they sum to netMinutes. A day absent from the map is a day
   * the schedule does not work (WP-15.S2: overtime is judged day by day).
   */
  netByDay: Record<string, number>;
};

/**
 * Net capacity for one person: the minutes their own schedule expects, less the
 * working days they are on approved leave or a holiday. A day removed by both is
 * removed once, as holiday-inside-leave always was; and a day the schedule does
 * not work is never "leave", so leave over a weekend costs nothing.
 */
export function netCapacity(input: {
  from: Date;
  to: Date;
  employeeId: string;
  schedule: PersonSchedule | undefined;
  calendar: CalendarFacts;
}): NetCapacity {
  const out: NetCapacity = {
    scheduledMinutes: 0,
    leaveMinutes: 0,
    holidayMinutes: 0,
    netMinutes: 0,
    leaveDays: 0,
    holidayDays: 0,
    scheduledDays: 0,
    basis: 'SCHEDULE',
    netByDay: {},
  };
  let assumed = false;
  let noSchedule = 0;
  const start = Date.UTC(
    input.from.getUTCFullYear(),
    input.from.getUTCMonth(),
    input.from.getUTCDate(),
  );
  for (let t = start; t < input.to.getTime(); t += DAY) {
    const day = dayKey(new Date(t));
    const schedule = input.schedule?.scheduleOn(day) ?? null;
    let expectation: DayExpectation;
    if (schedule) {
      expectation = expectationOn(schedule, day);
      if (
        expectation.basis === 'DERIVED_FROM_HOURS' ||
        expectation.basis === 'ASSUMED_STANDARD_DAY'
      ) {
        assumed = true;
      }
    } else {
      // No schedule applies: the plain working week, named as such.
      const weekday = new Date(t).getUTCDay();
      const working = weekday !== 0 && weekday !== 6;
      expectation = {
        working,
        minutes: working ? STANDARD_DAY_MINUTES : 0,
        basis: working ? 'ASSUMED_STANDARD_DAY' : null,
      };
      if (working) noSchedule += 1;
    }
    if (!expectation.working) continue;
    out.scheduledDays += 1;
    out.scheduledMinutes += expectation.minutes;
    let removed = 0;
    const off = isDayOff(input.calendar, input.employeeId, day);
    if (off.off && off.reason === 'LEAVE') {
      out.leaveDays += 1;
      out.leaveMinutes += expectation.minutes;
      removed = expectation.minutes;
    } else if (off.off) {
      out.holidayDays += 1;
      out.holidayMinutes += expectation.minutes;
      removed = expectation.minutes;
    } else if (isHalfDayHoliday(input.calendar, input.employeeId, day)) {
      // Half of the day's scheduled minutes are gone; the person still works the rest.
      out.holidayDays += 0.5;
      removed = Math.round(expectation.minutes / 2);
      out.holidayMinutes += removed;
    }
    out.netByDay[day] = Math.max(0, expectation.minutes - removed);
  }
  out.netMinutes = Math.max(
    0,
    out.scheduledMinutes - out.leaveMinutes - out.holidayMinutes,
  );
  if (noSchedule > 0 && noSchedule === out.scheduledDays) {
    out.basis = 'NO_SCHEDULE';
  } else if (assumed || noSchedule > 0) {
    out.basis = 'PARTLY_ASSUMED';
  }
  return out;
}
