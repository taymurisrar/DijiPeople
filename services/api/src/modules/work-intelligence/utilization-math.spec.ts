import {
  netCapacity,
  type PersonSchedule,
  type ScheduleDayRow,
  type ScheduleView,
} from '../work-items/work-schedule-capacity';
import type { CalendarFacts } from '../work-items/work-calendar';
import {
  computeUtilization,
  reconcileEvidence,
  unionMinutes,
  type ContributionEvidence,
  type TimesheetEvidence,
} from './utilization-math';
import {
  costOf,
  marginOf,
  planRateChange,
  rateOn,
  type RateWindow,
} from './labor-rate-math';

/*
 * DP-MASTER WP-15.S1 acceptance fixtures. Every expected number below was worked out
 * by hand first and is written next to its assertion; none was copied from output.
 *
 * 2026-12-06 is a Sunday. The shift worker's week is Sunday 12-06 .. Saturday 12-12,
 * period [12-06, 12-13).
 */
const at = (iso: string) => new Date(iso);
const ts = (
  id: string,
  over: Partial<TimesheetEvidence> = {},
): TimesheetEvidence => ({
  id,
  date: at('2026-12-06T00:00:00Z'),
  startTime: null,
  endTime: null,
  minutes: 0,
  billable: false,
  projectId: null,
  ...over,
});
const con = (
  id: string,
  startsAt: string,
  endsAt: string,
  projectId: string | null = null,
): ContributionEvidence => ({
  id,
  startsAt: at(startsAt),
  endsAt: at(endsAt),
  projectId,
});

const dayRow = (
  dayOfWeek: ScheduleDayRow['dayOfWeek'],
  expectedHours: number,
): ScheduleDayRow => ({
  dayOfWeek,
  isWorkingDay: true,
  startTime: null,
  endTime: null,
  breakMinutes: 0,
  expectedHours,
  rotationWeek: null,
  shift: null,
});

const sunThu6h: ScheduleView = {
  id: 's',
  name: 'Sun-Thu 6h',
  isDefault: false,
  businessUnitId: null,
  organizationId: null,
  weeklyWorkDays: ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY'],
  standardStartTime: '08:00',
  standardEndTime: '14:00',
  standardHoursPerWeek: null,
  effectiveStartDate: null,
  effectiveEndDate: null,
  days: (['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY'] as const).map(
    (d) => dayRow(d, 6),
  ),
};
const personOn = (s: ScheduleView | null): PersonSchedule => ({
  scheduleOn: () => s,
  hasSchedule: Boolean(s),
});

describe('(a) a shift worker: Sunday to Thursday, six hours, one leave day, one half-day holiday', () => {
  const calendar: CalendarFacts = {
    // Monday 12-07 is approved leave.
    leave: new Map([
      ['emp', [{ startDate: at('2026-12-07'), endDate: at('2026-12-07') }]],
    ]),
    holidays: new Map(),
    // Wednesday 12-09 is a half-day holiday.
    halfDays: new Map([['emp', [at('2026-12-09')]]]),
  };
  const net = netCapacity({
    from: at('2026-12-06'),
    to: at('2026-12-13'),
    employeeId: 'emp',
    schedule: personOn(sunThu6h),
    calendar,
  });

  it('reconciles the denominator by hand', () => {
    // Scheduled: Sun, Mon, Tue, Wed, Thu = 5 days x 360 = 1800.
    expect(net.scheduledMinutes).toBe(1800);
    // Leave: Monday = 360. Half-day holiday: Wednesday = 360 / 2 = 180.
    expect(net.leaveMinutes).toBe(360);
    expect(net.holidayMinutes).toBe(180);
    expect(net.leaveDays).toBe(1);
    expect(net.holidayDays).toBe(0.5);
    // Net capacity: 1800 - 360 - 180 = 1260.
    expect(net.netMinutes).toBe(1260);
    expect(net.basis).toBe('SCHEDULE');
  });

  it('computes utilization, blocked and missing time from that denominator', () => {
    // Approved timesheet hours: Sun 6h (360), Tue 6h (360), Wed 3h (180) = 900.
    const r = reconcileEvidence({
      from: at('2026-12-06'),
      to: at('2026-12-13'),
      timesheet: [
        ts('sun', { date: at('2026-12-06'), minutes: 360 }),
        ts('tue', { date: at('2026-12-08'), minutes: 360 }),
        ts('wed', { date: at('2026-12-09'), minutes: 180 }),
      ],
      contributions: [],
    });
    expect(r.recognisedMinutes).toBe(900);
    const u = computeUtilization({
      capacityMinutes: net.netMinutes,
      recognisedMinutes: r.recognisedMinutes,
      blockedMinutes: 120,
    });
    // 900 / 1260 = 0.714285... -> 71 %.
    expect(u.utilizationPercent).toBe(71);
    // Missing: 1260 - 900 - 120 = 240.
    expect(u.missingMinutes).toBe(240);
    // Blocked is reported beside effort and does not reduce it.
    expect(u.recognisedMinutes).toBe(900);
  });

  it('never counts leave as idle: leave over a non-working day costs nothing', () => {
    const saturdayLeave = netCapacity({
      from: at('2026-12-06'),
      to: at('2026-12-13'),
      employeeId: 'emp',
      schedule: personOn(sunThu6h),
      calendar: {
        leave: new Map([
          ['emp', [{ startDate: at('2026-12-12'), endDate: at('2026-12-12') }]],
        ]),
        holidays: new Map(),
      },
    });
    // Saturday is not scheduled, so net stays 5 x 360 = 1800.
    expect(saturdayLeave.netMinutes).toBe(1800);
  });
});

describe('(b) a service worker: queue work with a blocker overlapping it', () => {
  // One Monday, no schedule at all: the plain 8h day is used and named as assumed.
  const period = { from: at('2026-11-30'), to: at('2026-12-01') };
  const net = netCapacity({
    ...period,
    employeeId: 'svc',
    schedule: undefined,
    calendar: { leave: new Map(), holidays: new Map() },
  });
  // Evidence: verified contribution intervals 09:00-12:00 (180) and 13:00-16:00 (180).
  const r = reconcileEvidence({
    ...period,
    timesheet: [],
    contributions: [
      con('q1', '2026-11-30T09:00:00Z', '2026-11-30T12:00:00Z'),
      con('q2', '2026-11-30T13:00:00Z', '2026-11-30T16:00:00Z'),
    ],
  });

  it('states the assumed basis rather than hiding it', () => {
    expect(net.netMinutes).toBe(480);
    expect(net.basis).toBe('NO_SCHEDULE');
  });

  it('keeps blocked time beside effort, merging overlapping blockers', () => {
    // Blocker A 11:00-14:00 and blocker B 13:00-15:00 overlap: the union is
    // 11:00-15:00 = 240, not 180 + 120 = 300.
    const blocked = unionMinutes(
      [
        {
          start: at('2026-11-30T11:00:00Z').getTime(),
          end: at('2026-11-30T14:00:00Z').getTime(),
        },
        {
          start: at('2026-11-30T13:00:00Z').getTime(),
          end: at('2026-11-30T15:00:00Z').getTime(),
        },
      ],
      period,
    );
    expect(blocked).toBe(240);
    // Recognised stays 180 + 180 = 360 even though a blocker sits over part of it.
    expect(r.recognisedMinutes).toBe(360);
    const u = computeUtilization({
      capacityMinutes: net.netMinutes,
      recognisedMinutes: r.recognisedMinutes,
      blockedMinutes: blocked,
    });
    // 360 / 480 = 75 %.
    expect(u.utilizationPercent).toBe(75);
    // Missing would be 480 - 360 - 240 = -120: floored at 0, never negative.
    expect(u.missingMinutes).toBe(0);
  });

  it('clips a blocker that began before the period to the period only', () => {
    // 2026-11-29T20:00 to 2026-11-30T02:00 overlaps the day by 02:00 - 00:00 = 120.
    expect(
      unionMinutes(
        [
          {
            start: at('2026-11-29T20:00:00Z').getTime(),
            end: at('2026-11-30T02:00:00Z').getTime(),
          },
        ],
        period,
      ),
    ).toBe(120);
  });
});

describe('(c) a project worker: timesheet and contribution evidence of the same time', () => {
  const period = { from: at('2026-12-07'), to: at('2026-12-08') };

  it('counts overlapping placed evidence once', () => {
    // Timesheet 09:00-13:00 (240). Contribution 11:00-15:00 (240).
    // Union 09:00-15:00 = 360. Removed 480 - 360 = 120.
    const r = reconcileEvidence({
      ...period,
      timesheet: [
        ts('t1', {
          date: at('2026-12-07'),
          startTime: at('2026-12-07T09:00:00Z'),
          endTime: at('2026-12-07T13:00:00Z'),
          minutes: 240,
        }),
      ],
      contributions: [
        con('c1', '2026-12-07T11:00:00Z', '2026-12-07T15:00:00Z'),
      ],
    });
    expect(r.recognisedMinutes).toBe(360);
    expect(r.overlapRemovedMinutes).toBe(120);
    expect(r.overlapsRejected).toBe(1);
    const timesheetRow = r.rows.find((x) => x.id === 't1')!;
    const contributionRow = r.rows.find((x) => x.id === 'c1')!;
    expect(timesheetRow.decision).toBe('COUNTED');
    expect(timesheetRow.countedMinutes).toBe(240);
    // The contribution keeps only 13:00-15:00 = 120.
    expect(contributionRow.decision).toBe('PARTLY_COUNTED');
    expect(contributionRow.countedMinutes).toBe(120);
  });

  it('counts a contribution wholly inside an approved entry as nothing extra', () => {
    // Timesheet 09:00-17:00 (480). Contribution 10:00-12:00 (120) is inside it.
    const r = reconcileEvidence({
      ...period,
      timesheet: [
        ts('t1', {
          date: at('2026-12-07'),
          startTime: at('2026-12-07T09:00:00Z'),
          endTime: at('2026-12-07T17:00:00Z'),
          minutes: 480,
        }),
      ],
      contributions: [
        con('c1', '2026-12-07T10:00:00Z', '2026-12-07T12:00:00Z'),
      ],
    });
    expect(r.recognisedMinutes).toBe(480);
    expect(r.rows.find((x) => x.id === 'c1')!.decision).toBe(
      'NOT_COUNTED_OVERLAP',
    );
  });

  it('lets an hours-only entry corroborate contribution time up to its hours', () => {
    // Hours-only 240. Contribution 10:00-12:00 (120): absorbed, recognised 240.
    const absorbed = reconcileEvidence({
      ...period,
      timesheet: [ts('t1', { date: at('2026-12-07'), minutes: 240 })],
      contributions: [
        con('c1', '2026-12-07T10:00:00Z', '2026-12-07T12:00:00Z'),
      ],
    });
    expect(absorbed.recognisedMinutes).toBe(240);
    // Hours-only 120. Contribution 10:00-14:00 (240): 240 - 120 = 120 extra.
    // Recognised 120 + 120 = 240.
    const beyond = reconcileEvidence({
      ...period,
      timesheet: [ts('t1', { date: at('2026-12-07'), minutes: 120 })],
      contributions: [
        con('c1', '2026-12-07T10:00:00Z', '2026-12-07T14:00:00Z'),
      ],
    });
    expect(beyond.recognisedMinutes).toBe(240);
    expect(beyond.rows.find((x) => x.id === 'c1')!.countedMinutes).toBe(120);
  });

  it('counts two contributions of the same hour once', () => {
    // Both 09:00-10:00 (60 each). One hour of life = 60, one row not counted.
    const r = reconcileEvidence({
      ...period,
      timesheet: [],
      contributions: [
        con('a', '2026-12-07T09:00:00Z', '2026-12-07T10:00:00Z'),
        con('b', '2026-12-07T09:00:00Z', '2026-12-07T10:00:00Z'),
      ],
    });
    expect(r.recognisedMinutes).toBe(60);
    expect(r.overlapsRejected).toBe(1);
  });

  it('splits an overnight interval at midnight, each day counted on its own date', () => {
    // 22:00 to 02:00 = 240: 120 on 12-07 and 120 on 12-08.
    const r = reconcileEvidence({
      from: at('2026-12-07'),
      to: at('2026-12-09'),
      timesheet: [],
      contributions: [con('n', '2026-12-07T22:00:00Z', '2026-12-08T02:00:00Z')],
    });
    expect(r.byDay).toEqual({ '2026-12-07': 120, '2026-12-08': 120 });
    expect(r.recognisedMinutes).toBe(240);
  });

  it('never double counts across projects: each minute is credited to one row', () => {
    // Two timesheet entries for different projects, both 09:00-11:00.
    const r = reconcileEvidence({
      ...period,
      timesheet: [
        ts('p1', {
          startTime: at('2026-12-07T09:00:00Z'),
          endTime: at('2026-12-07T11:00:00Z'),
          minutes: 120,
          projectId: 'A',
        }),
        ts('p2', {
          startTime: at('2026-12-07T09:00:00Z'),
          endTime: at('2026-12-07T11:00:00Z'),
          minutes: 120,
          projectId: 'B',
        }),
      ],
      contributions: [],
    });
    // 120, not 240; the first row by id wins deterministically.
    expect(r.recognisedMinutes).toBe(120);
    expect(r.rows.find((x) => x.id === 'p1')!.countedMinutes).toBe(120);
    expect(r.rows.find((x) => x.id === 'p2')!.countedMinutes).toBe(0);
  });
});

describe('(d) a zero or unknown denominator is unavailable, never zero percent', () => {
  it('reports UNAVAILABLE_NO_CAPACITY for zero capacity', () => {
    const u = computeUtilization({
      capacityMinutes: 0,
      recognisedMinutes: 300,
      blockedMinutes: 0,
    });
    expect(u.utilizationPercent).toBeNull();
    expect(u.unavailableReason).toBe('UNAVAILABLE_NO_CAPACITY');
    // The minutes still stand as the source of truth.
    expect(u.recognisedMinutes).toBe(300);
    expect(u.missingMinutes).toBe(0);
  });

  it('reports unavailable when the whole period is leave', () => {
    const allLeave = netCapacity({
      from: at('2026-12-06'),
      to: at('2026-12-11'),
      employeeId: 'emp',
      schedule: personOn(sunThu6h),
      calendar: {
        leave: new Map([
          ['emp', [{ startDate: at('2026-12-01'), endDate: at('2026-12-31') }]],
        ]),
        holidays: new Map(),
      },
    });
    // Sun-Thu 12-06..12-10 = 5 x 360 = 1800 scheduled, all removed by leave.
    expect(allLeave.netMinutes).toBe(0);
    expect(
      computeUtilization({
        capacityMinutes: allLeave.netMinutes,
        recognisedMinutes: 0,
        blockedMinutes: 0,
      }).utilizationPercent,
    ).toBeNull();
  });

  it('does not cap overtime: 600 recognised against 480 is 125 %', () => {
    // 600 / 480 = 1.25.
    expect(
      computeUtilization({
        capacityMinutes: 480,
        recognisedMinutes: 600,
        blockedMinutes: 0,
      }).utilizationPercent,
    ).toBe(125);
  });

  it('rounds to a whole percent only', () => {
    // 1 / 3 = 33.33 -> 33; 2 / 3 = 66.67 -> 67.
    expect(
      computeUtilization({
        capacityMinutes: 300,
        recognisedMinutes: 100,
        blockedMinutes: 0,
      }).utilizationPercent,
    ).toBe(33);
    expect(
      computeUtilization({
        capacityMinutes: 300,
        recognisedMinutes: 200,
        blockedMinutes: 0,
      }).utilizationPercent,
    ).toBe(67);
  });
});

describe('(e) a rate change in the middle of the period', () => {
  const rates: RateWindow[] = [
    // 10 per hour up to and including 12-07, 12 per hour from 12-08.
    {
      id: 'old',
      amount: '10.0000',
      currency: 'USD',
      effectiveFrom: '2026-01-01',
      effectiveTo: '2026-12-07',
    },
    {
      id: 'new',
      amount: '12.0000',
      currency: 'USD',
      effectiveFrom: '2026-12-08',
      effectiveTo: null,
    },
  ];

  it('prices each day at the rate in force that day', () => {
    expect(rateOn(rates, '2026-12-07')!.id).toBe('old');
    expect(rateOn(rates, '2026-12-08')!.id).toBe('new');
    // 12-07: 480 min x 10 / 60 = 80.   12-08: 480 min x 12 / 60 = 96.   Total 176.
    const cost = costOf(
      new Map([['p', { '2026-12-07': 480, '2026-12-08': 480 }]]),
      new Map([['p', rates]]),
    );
    expect(cost.byCurrency).toEqual([
      { currency: 'USD', amount: '176.00', minutes: 960 },
    ]);
    expect(cost.unratedMinutes).toBe(0);
  });

  it('reports a day with no rate as unrated, never as zero cost', () => {
    // 12-07 priced (480 x 10 / 60 = 80). 2025-12-31 is before any rate: 300 unrated.
    const cost = costOf(
      new Map([['p', { '2025-12-31': 300, '2026-12-07': 480 }]]),
      new Map([['p', rates]]),
    );
    expect(cost.unratedMinutes).toBe(300);
    expect(cost.byCurrency[0].amount).toBe('80.00');
  });

  it('keeps currencies apart and rounds once at the end', () => {
    // 20 min x 10.0000 USD = 200 / 60 = 3.33; 30 min x 4.0000 EUR = 120 / 60 = 2.00.
    const cost = costOf(
      new Map([
        ['a', { '2026-12-01': 20 }],
        ['b', { '2026-12-01': 30 }],
      ]),
      new Map([
        [
          'a',
          [
            {
              amount: '10',
              currency: 'USD',
              effectiveFrom: '2026-01-01',
              effectiveTo: null,
            },
          ],
        ],
        [
          'b',
          [
            {
              amount: '4',
              currency: 'EUR',
              effectiveFrom: '2026-01-01',
              effectiveTo: null,
            },
          ],
        ],
      ]),
    );
    expect(cost.byCurrency).toEqual([
      { currency: 'EUR', amount: '2.00', minutes: 30 },
      { currency: 'USD', amount: '3.33', minutes: 20 },
    ]);
  });

  it('computes a margin per currency, null where either side is missing', () => {
    const margin = marginOf(
      [
        { currency: 'USD', amount: '176.00', minutes: 960 },
        { currency: 'EUR', amount: '10.00', minutes: 60 },
      ],
      [{ currency: 'USD', amount: '200.00', minutes: 960 }],
    );
    // USD: 200.00 - 176.00 = 24.00. EUR has no billable side: null.
    expect(margin).toEqual([
      { currency: 'EUR', cost: '10.00', billableValue: null, margin: null },
      {
        currency: 'USD',
        cost: '176.00',
        billableValue: '200.00',
        margin: '24.00',
      },
    ]);
    expect(marginOf([], null)).toEqual([]);
  });
});

describe('(f) overlapping windows are rejected', () => {
  const open: RateWindow & { id: string } = {
    id: 'open',
    amount: 10,
    currency: 'USD',
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
  };

  it('ends the open rate the day before a later open-ended rate', () => {
    // New rate from 12-08: the open one ends 12-07.
    expect(
      planRateChange([open], {
        effectiveFrom: '2026-12-08',
        effectiveTo: null,
      }),
    ).toEqual({
      ok: true,
      endPrevious: { id: 'open', effectiveTo: '2026-12-07' },
    });
  });

  it('refuses a rate that starts on or before the open rate it would replace', () => {
    expect(
      planRateChange([open], {
        effectiveFrom: '2026-01-01',
        effectiveTo: null,
      }),
    ).toEqual({ ok: false, reason: 'BEFORE_OPEN_RATE' });
    expect(
      planRateChange([open], {
        effectiveFrom: '2025-06-01',
        effectiveTo: null,
      }),
    ).toEqual({ ok: false, reason: 'BEFORE_OPEN_RATE' });
  });

  it('refuses a closed window inside an open one rather than splitting it', () => {
    expect(
      planRateChange([open], {
        effectiveFrom: '2026-03-01',
        effectiveTo: '2026-03-31',
      }),
    ).toEqual({ ok: false, reason: 'OVERLAP' });
  });

  it('refuses a window whose end precedes its start, and accepts a gap', () => {
    expect(
      planRateChange([], {
        effectiveFrom: '2026-03-02',
        effectiveTo: '2026-03-01',
      }),
    ).toEqual({ ok: false, reason: 'INVALID_WINDOW' });
    const closed = { ...open, effectiveTo: '2026-06-30' };
    expect(
      planRateChange([closed], {
        effectiveFrom: '2026-07-02',
        effectiveTo: null,
      }),
    ).toEqual({ ok: true, endPrevious: null });
  });

  it('refuses to overlap a closed window', () => {
    const closed = { ...open, effectiveTo: '2026-06-30' };
    expect(
      planRateChange([closed], {
        effectiveFrom: '2026-06-30',
        effectiveTo: null,
      }),
    ).toEqual({ ok: false, reason: 'OVERLAP' });
  });
});

describe('computeUtilization with recorded outages (WP-38.S3)', () => {
  it('counts an outage minute out of capacity once, not twice', () => {
    // 2250 scheduled, a 150 minute outage: capacity 2100. The 150 outage minutes are
    // also inside the 270 blocked minutes (150 outage + 120 blocker elsewhere).
    // Missing = 2100 - 1500 recognised - (270 - 150) = 480, not 330.
    const u = computeUtilization({
      capacityMinutes: 2250 - 150,
      recognisedMinutes: 1500,
      blockedMinutes: 270,
      downtimeCapacityMinutes: 150,
    });
    expect(u).toMatchObject({
      capacityMinutes: 2100,
      recognisedMinutes: 1500,
      blockedMinutes: 270,
      missingMinutes: 480,
      utilizationPercent: 71,
    });
  });

  it('is unchanged when there is no outage', () => {
    expect(
      computeUtilization({
        capacityMinutes: 2250,
        recognisedMinutes: 1500,
        blockedMinutes: 120,
      }).missingMinutes,
    ).toBe(630);
  });

  it('never lets an outage reduce what was recognised', () => {
    const without = computeUtilization({
      capacityMinutes: 2250,
      recognisedMinutes: 1500,
      blockedMinutes: 0,
    });
    const withOutage = computeUtilization({
      capacityMinutes: 2100,
      recognisedMinutes: 1500,
      blockedMinutes: 150,
      downtimeCapacityMinutes: 150,
    });
    expect(withOutage.recognisedMinutes).toBe(without.recognisedMinutes);
  });
});
