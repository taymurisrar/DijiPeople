import {
  Prisma,
  TimesheetCompletionStatus,
  TimesheetDayType,
  TimesheetPayrollStatus,
  TimesheetWeekStatus,
} from '@prisma/client';
import { TimesheetCalculationService } from './timesheet-calculation.service';

// WP-06.S6. A recalculation triggered by a READ (lazy generation / repair) that
// lands on the stored values must not move the optimistic-lock versions, or a
// second open editor goes stale and its next save fails with 409.

type Row = Record<string, unknown> & { version?: number };

function applyUpdate(row: Row, data: Record<string, unknown>) {
  for (const [key, value] of Object.entries(data)) {
    if (
      value &&
      typeof value === 'object' &&
      'increment' in (value as Record<string, unknown>)
    ) {
      row[key] =
        Number(row[key] ?? 0) +
        Number((value as { increment: number }).increment);
    } else {
      row[key] = value;
    }
  }
}

function build(enteredByEntry: number) {
  const day: Row & { entries: Array<Record<string, unknown>> } = {
    id: 'day-1',
    date: new Date('2026-07-13T00:00:00.000Z'),
    dayType: TimesheetDayType.WORKING_DAY,
    availableHours: new Prisma.Decimal(8),
    expectedHours: new Prisma.Decimal(8),
    attendanceHours: new Prisma.Decimal(8),
    approvedLeaveHours: new Prisma.Decimal(0),
    enteredHours: new Prisma.Decimal(0),
    completionStatus: TimesheetCompletionStatus.MISSING,
    varianceMinutes: 0,
    varianceStatus: 'MATCHED',
    version: 1,
    entries: [
      { hours: new Prisma.Decimal(enteredByEntry), billableFlag: true },
    ],
  };
  const zero = () => new Prisma.Decimal(0);
  const week: Row & { days: unknown[] } = {
    id: 'week-1',
    weekNumber: 1,
    startDate: new Date('2026-07-13T00:00:00.000Z'),
    endDate: new Date('2026-07-19T00:00:00.000Z'),
    status: TimesheetWeekStatus.INCOMPLETE,
    requiredHours: zero(),
    enteredHours: zero(),
    leaveHours: zero(),
    holidayHours: zero(),
    weekendHours: zero(),
    billableHours: zero(),
    nonBillableHours: zero(),
    overtimeHours: zero(),
    payrollEligibility: false,
    version: 1,
    days: [day],
  };
  const timesheet: Row & { weeks: unknown[] } = {
    id: 'ts-1',
    employeeId: 'emp-1',
    periodStart: new Date('2026-07-01T00:00:00.000Z'),
    completionPercentage: zero(),
    requiredHours: zero(),
    enteredHours: zero(),
    approvedLeaveHours: zero(),
    holidayHours: zero(),
    weekendHours: zero(),
    billableHours: zero(),
    nonBillableHours: zero(),
    overtimeHours: zero(),
    payrollStatus: TimesheetPayrollStatus.NOT_APPLICABLE,
    version: 1,
    weeks: [week],
  };
  const prisma = {
    timesheet: {
      findFirst: jest.fn(async () => timesheet),
    },
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        timesheetDay: {
          update: async ({ data }: { data: Record<string, unknown> }) =>
            applyUpdate(day, data),
        },
        timesheetWeek: {
          update: async ({ data }: { data: Record<string, unknown> }) =>
            applyUpdate(week, data),
        },
        timesheet: {
          update: async ({ data }: { data: Record<string, unknown> }) =>
            applyUpdate(timesheet, data),
        },
      }),
    ),
  };
  const policyResolver = {
    resolveForEmployee: jest.fn(async () => ({
      values: { payrollUsage: 'NOT_USED' },
      effectivePolicy: null,
      effectiveAt: new Date('2026-07-01T00:00:00.000Z'),
      appliedPolicies: [],
    })),
  };
  const service = new TimesheetCalculationService(
    prisma as never,
    policyResolver as never,
  );
  return { service, day, week, timesheet };
}

describe('TimesheetCalculationService version stability (WP-06.S6)', () => {
  it('bumps the versions once when stored totals really change', async () => {
    const { service, day, week, timesheet } = build(8);
    await service.recalculate('tenant-1', 'ts-1');
    expect(day.version).toBe(2);
    expect(week.version).toBe(2);
    expect(timesheet.version).toBe(2);
  });

  it('a second recalculation over the same data leaves every version untouched', async () => {
    const { service, day, week, timesheet } = build(8);
    await service.recalculate('tenant-1', 'ts-1');
    const before = [day.version, week.version, timesheet.version];
    await service.recalculate('tenant-1', 'ts-1');
    await service.recalculate('tenant-1', 'ts-1');
    expect([day.version, week.version, timesheet.version]).toEqual(before);
  });

  it('a real change in entered hours still bumps the versions', async () => {
    const { service, day, week, timesheet } = build(8);
    await service.recalculate('tenant-1', 'ts-1');
    const before = [day.version, week.version, timesheet.version];
    day.entries = [{ hours: new Prisma.Decimal(4), billableFlag: true }];
    await service.recalculate('tenant-1', 'ts-1');
    expect(day.version).toBe((before[0] as number) + 1);
    expect(week.version).toBe((before[1] as number) + 1);
    expect(timesheet.version).toBe((before[2] as number) + 1);
  });
});
