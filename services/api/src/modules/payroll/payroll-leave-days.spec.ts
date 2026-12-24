import { Prisma } from '@prisma/client';
import { resolveApprovedLeaveDaysInPeriod } from './payroll-run.service';

const d = (value: string) => new Date(`${value}T00:00:00.000Z`);
const days = (input: {
  start: string;
  end: string;
  total: string | null;
  periodStart?: string;
  periodEnd?: string;
}) =>
  resolveApprovedLeaveDaysInPeriod({
    startDate: d(input.start),
    endDate: d(input.end),
    totalDays: input.total === null ? null : new Prisma.Decimal(input.total),
    periodStart: d(input.periodStart ?? '2026-01-01'),
    periodEnd: d(input.periodEnd ?? '2026-01-31'),
  }).toString();

describe('resolveApprovedLeaveDaysInPeriod (BUG-4795)', () => {
  it('uses the approved totalDays for a leave wholly inside the period', () => {
    // Fri-Mon is four calendar days but two approved days.
    expect(days({ start: '2026-01-09', end: '2026-01-12', total: '2' })).toBe(
      '2',
    );
  });

  it('keeps half days', () => {
    expect(days({ start: '2026-01-14', end: '2026-01-14', total: '0.5' })).toBe(
      '0.5',
    );
  });

  it('pro-rates totalDays by the calendar share inside the period when it crosses a boundary', () => {
    // 2025-12-30..2026-01-02: 4 calendar days, 2 in January, 3 approved days.
    expect(days({ start: '2025-12-30', end: '2026-01-02', total: '3' })).toBe(
      '1.5',
    );
  });

  it('parts across two periods add back to totalDays', () => {
    const jan = new Prisma.Decimal(
      days({ start: '2025-12-30', end: '2026-01-02', total: '3' }),
    );
    const dec = new Prisma.Decimal(
      days({
        start: '2025-12-30',
        end: '2026-01-02',
        total: '3',
        periodStart: '2025-12-01',
        periodEnd: '2025-12-31',
      }),
    );
    expect(jan.plus(dec).toString()).toBe('3');
  });

  it('is zero when the leave does not touch the period', () => {
    expect(days({ start: '2026-02-02', end: '2026-02-03', total: '2' })).toBe(
      '0',
    );
  });

  it('falls back to calendar-day overlap when totalDays is not positive', () => {
    expect(days({ start: '2026-01-09', end: '2026-01-12', total: '0' })).toBe(
      '4',
    );
    expect(days({ start: '2026-01-09', end: '2026-01-12', total: null })).toBe(
      '4',
    );
  });
});
