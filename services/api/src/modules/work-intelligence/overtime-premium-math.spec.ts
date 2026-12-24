import { Prisma } from '@prisma/client';
import { costOf, type RateWindow } from './labor-rate-math';
import {
  capBucket,
  capMinutes,
  multiplierFor,
  premiumForDay,
  windowHoldsWholeBuckets,
} from './overtime-premium-math';

/*
 * Overtime premium (WP-15.S2 residual 3), worked by hand. Rate 60.00/h, so one minute
 * is 1.00. A project's 240 minutes on a day the person recognised 480 and was approved
 * for 90 minutes of overtime (work evidence shows 120) under a 1.5 policy.
 */
const policy = {
  rateMultiplier: 1.25,
  normalOtMultiplier: 1.5,
  weekendOtMultiplier: 2,
};
const rate: RateWindow = {
  amount: '60.0000',
  currency: 'USD',
  effectiveFrom: '2026-01-01',
  effectiveTo: null,
};
const dec = (n: number) => new Prisma.Decimal(n);

describe('premiumForDay', () => {
  const base = {
    overtimeMinutes: 120,
    approvedOvertimeMinutes: 90,
    projectMinutes: 240,
    personRecognisedMinutes: 480,
    policy,
    dayKind: 'NORMAL' as const,
  };

  it('pays the smaller of worked and approved overtime, split by the project share', () => {
    const r = premiumForDay(base);
    // min(120, 90) = 90 eligible; the project holds 240/480 of the day = 45 minutes.
    expect(r.eligibleMinutes).toBe(90);
    expect(r.appliedMinutes.toNumber()).toBe(45);
    // The increment only: 45 x (1.5 - 1) = 22.5 base-rate-equivalent minutes.
    expect(r.extraEquivalentMinutes.toNumber()).toBe(22.5);
  });

  it('pays nothing for overtime nobody approved', () => {
    expect(
      premiumForDay({ ...base, approvedOvertimeMinutes: 0 }).eligibleMinutes,
    ).toBe(0);
  });

  it('pays nothing below the policy minimum, nor for a multiplier of 1 or less', () => {
    expect(
      premiumForDay({ ...base, policy: { ...policy, minimumOtMinutes: 100 } })
        .eligibleMinutes,
    ).toBe(0);
    expect(
      premiumForDay({
        ...base,
        policy: { rateMultiplier: 1, normalOtMultiplier: 1 },
      }).eligibleMinutes,
    ).toBe(0);
  });

  it('picks the weekend, holiday or normal multiplier, falling back to rateMultiplier', () => {
    expect(multiplierFor(policy, 'WEEKEND').toNumber()).toBe(2);
    expect(multiplierFor(policy, 'NORMAL').toNumber()).toBe(1.5);
    // No holiday multiplier set: the policy's own base multiplier applies.
    expect(multiplierFor(policy, 'HOLIDAY').toNumber()).toBe(1.25);
  });
});

describe('cost with the premium increment', () => {
  const minutes = new Map([['e1', { '2026-03-02': 240 }]]);
  const rates = new Map([['e1', [rate]]]);

  it('costs the 240 base minutes once (240.00) and adds only 22.50, total 262.50', () => {
    const premium = new Map([['e1', { '2026-03-02': dec(22.5) }]]);
    const r = costOf(minutes, rates, premium);
    expect(r.byCurrency).toEqual([
      { currency: 'USD', amount: '262.50', minutes: 240 },
    ]);
    expect(r.overtimePremium).toEqual([{ currency: 'USD', amount: '22.50' }]);
    // Not 360.00: the minutes are not re-costed at the whole 1.5 rate.
    expect(r.byCurrency[0].amount).not.toBe('360.00');
  });

  it('is unchanged without a premium, and carries no premium line', () => {
    const r = costOf(minutes, rates);
    expect(r.byCurrency[0].amount).toBe('240.00');
    expect(r.overtimePremium).toEqual([]);
  });

  it('adds no premium on a day with no rate, and still reports those minutes unrated', () => {
    const premium = new Map([['e1', { '2026-03-02': dec(22.5) }]]);
    const r = costOf(minutes, new Map(), premium);
    expect(r.byCurrency).toEqual([]);
    expect(r.unratedMinutes).toBe(240);
    expect(r.overtimePremium).toEqual([]);
  });

  it('rounds once: three days of 0.1 premium minutes at 60/h are 0.30, not 0.30 per day', () => {
    const m = new Map([['e1', { a: 10, b: 10, c: 10 }]]);
    const p = new Map([['e1', { a: dec(0.1), b: dec(0.1), c: dec(0.1) }]]);
    const r = costOf(m, rates, p);
    // base 30 min = 30.00; premium raw 60 x 0.3 / 60 = 0.30.
    expect(r.byCurrency[0].amount).toBe('30.30');
    expect(r.overtimePremium[0].amount).toBe('0.30');
  });
});

/*
 * ITEM-0258 residuals: the policy's cap, rounding step and night multiplier. Rate 60.00/h.
 */
describe('premiumForDay with cap, rounding and a night multiplier', () => {
  const night = { ...policy, nightOtMultiplier: 2 };
  const base = {
    overtimeMinutes: 120,
    approvedOvertimeMinutes: 100,
    projectMinutes: 480,
    personRecognisedMinutes: 480,
    policy,
    dayKind: 'NORMAL' as const,
  };

  it('floors the eligible minutes to the rounding step: 100 approved at 15 is 90', () => {
    const r = premiumForDay({
      ...base,
      policy: { ...policy, roundToMinutes: 15 },
    });
    expect(r.eligibleMinutes).toBe(90);
    // 90 x (1.5 - 1) = 45.
    expect(r.extraEquivalentMinutes.toNumber()).toBe(45);
  });

  it('pays nothing when rounding takes the eligible minutes to zero', () => {
    const r = premiumForDay({
      ...base,
      approvedOvertimeMinutes: 10,
      policy: { ...policy, roundToMinutes: 15 },
    });
    expect(r.eligibleMinutes).toBe(0);
  });

  it('caps the day: 1.5 hours is 90 minutes, whatever was approved', () => {
    const r = premiumForDay({
      ...base,
      approvedOvertimeMinutes: 120,
      policy: { ...policy, maximumOtHours: 1.5 },
    });
    expect(r.eligibleMinutes).toBe(90);
  });

  it('counts what the bucket already paid: 120 cap, 90 used, 30 left', () => {
    const r = premiumForDay({
      ...base,
      approvedOvertimeMinutes: 120,
      usedInBucketMinutes: 90,
      policy: { ...policy, maximumOtHours: 2 },
    });
    expect(r.eligibleMinutes).toBe(30);
    expect(
      premiumForDay({
        ...base,
        usedInBucketMinutes: 120,
        policy: { ...policy, maximumOtHours: 2 },
      }).eligibleMinutes,
    ).toBe(0);
  });

  it('rounds first and caps second: 100 -> 90, cap 80 -> 80', () => {
    const r = premiumForDay({
      ...base,
      policy: { ...policy, roundToMinutes: 15, maximumOtHours: 80 / 60 },
    });
    expect(r.eligibleMinutes).toBe(80);
  });

  it('pays the night multiplier on a night shift, and one multiplier only on a holiday night', () => {
    const r = premiumForDay({ ...base, policy: night, dayKind: 'NIGHT' });
    // 100 x (2 - 1) = 100, not 100 x 0.5 as on a normal day.
    expect(r.extraEquivalentMinutes.toNumber()).toBe(100);
    const holiday = premiumForDay({
      ...base,
      policy: { ...night, holidayOtMultiplier: 3 },
      dayKind: 'HOLIDAY',
    });
    expect(holiday.extraEquivalentMinutes.toNumber()).toBe(200);
  });

  it('falls back to the normal multiplier when the policy has no night multiplier', () => {
    expect(multiplierFor(policy, 'NIGHT').toNumber()).toBe(1.5);
    expect(multiplierFor(night, 'NIGHT').toNumber()).toBe(2);
  });

  it('shares the capped minutes by project: 90 capped, a project holding a quarter gets 22.5', () => {
    const r = premiumForDay({
      ...base,
      projectMinutes: 120,
      policy: { ...policy, maximumOtHours: 1.5 },
    });
    expect(r.eligibleMinutes).toBe(90);
    expect(r.appliedMinutes.toNumber()).toBe(22.5);
  });
});

describe('cap buckets', () => {
  it('a week starts on Monday and a month on the first', () => {
    expect(capBucket('2026-12-01', 'DAILY')).toBe('2026-12-01');
    expect(capBucket('2026-12-06', 'WEEKLY')).toBe('2026-11-30');
    expect(capBucket('2026-12-07', 'WEEKLY')).toBe('2026-12-07');
    expect(capBucket('2026-12-31', 'MONTHLY')).toBe('2026-12');
  });

  it('knows whether a window holds whole buckets', () => {
    expect(windowHoldsWholeBuckets('2026-11-30', '2026-12-07', 'WEEKLY')).toBe(
      true,
    );
    expect(windowHoldsWholeBuckets('2026-12-01', '2026-12-07', 'WEEKLY')).toBe(
      false,
    );
    expect(windowHoldsWholeBuckets('2026-12-01', '2027-01-01', 'MONTHLY')).toBe(
      true,
    );
    expect(windowHoldsWholeBuckets('2026-12-02', '2027-01-01', 'MONTHLY')).toBe(
      false,
    );
    expect(windowHoldsWholeBuckets('2026-12-02', '2026-12-03', 'DAILY')).toBe(
      true,
    );
  });

  it('a cap in hours is whole minutes, and absent means none', () => {
    expect(capMinutes({ rateMultiplier: 1.5, maximumOtHours: 1.5 })).toBe(90);
    expect(capMinutes({ rateMultiplier: 1.5 })).toBeNull();
  });
});
