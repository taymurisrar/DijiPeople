import { Prisma } from '@prisma/client';
import { costOf, type RateWindow } from './labor-rate-math';
import { multiplierFor, premiumForDay } from './overtime-premium-math';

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
