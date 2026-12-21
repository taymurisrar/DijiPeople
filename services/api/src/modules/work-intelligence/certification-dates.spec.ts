import {
  EXPIRED_STAGE,
  addMonths,
  certificateState,
  reminderStageFor,
} from './certification-dates';

const OFFSETS = [60, 30, 7];

describe('certificate calendar arithmetic', () => {
  it('adds months and clamps to the last day of the month', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-12-15', 12)).toBe('2027-12-15');
    expect(addMonths('2026-11-30', 3)).toBe('2027-02-28');
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
  });

  it('is valid all of the expiry day and expired the day after', () => {
    const base = {
      verification: 'VERIFIED' as const,
      supersededAt: null,
      offsets: OFFSETS,
    };
    expect(
      certificateState({
        ...base,
        expiresOn: '2026-12-10',
        todayLabel: '2026-12-10',
      }),
    ).toBe('EXPIRING');
    expect(
      certificateState({
        ...base,
        expiresOn: '2026-12-10',
        todayLabel: '2026-12-11',
      }),
    ).toBe('EXPIRED');
    expect(
      certificateState({
        ...base,
        expiresOn: '2027-12-10',
        todayLabel: '2026-12-10',
      }),
    ).toBe('VALID');
    expect(
      certificateState({
        ...base,
        expiresOn: '2027-02-08',
        todayLabel: '2026-12-10',
      }),
    ).toBe('EXPIRING'); // 60 days
    expect(
      certificateState({
        ...base,
        expiresOn: '2027-02-09',
        todayLabel: '2026-12-10',
      }),
    ).toBe('VALID'); // 61 days
    expect(
      certificateState({ ...base, expiresOn: null, todayLabel: '2026-12-10' }),
    ).toBe('VALID');
  });

  it('revoked and superseded and pending outrank the dates', () => {
    const d = {
      expiresOn: '2020-01-01',
      todayLabel: '2026-12-10',
      offsets: OFFSETS,
    };
    expect(
      certificateState({
        ...d,
        verification: 'REVOKED',
        supersededAt: new Date(),
      }),
    ).toBe('REVOKED');
    expect(
      certificateState({
        ...d,
        verification: 'VERIFIED',
        supersededAt: new Date(),
      }),
    ).toBe('SUPERSEDED');
    expect(
      certificateState({ ...d, verification: 'PENDING', supersededAt: null }),
    ).toBe('PENDING');
  });

  it('picks the closest reminder stage still ahead, once past is expired', () => {
    const today = '2026-12-10';
    expect(reminderStageFor('2027-03-01', today, OFFSETS)).toBeNull(); // 81 days
    expect(reminderStageFor('2027-02-08', today, OFFSETS)).toBe(60); // 60
    expect(reminderStageFor('2027-01-30', today, OFFSETS)).toBe(60); // 51: 30 is behind, 60 is closest ahead
    expect(reminderStageFor('2027-01-09', today, OFFSETS)).toBe(30); // 30
    expect(reminderStageFor('2026-12-17', today, OFFSETS)).toBe(7); // 7
    expect(reminderStageFor('2026-12-13', today, OFFSETS)).toBe(7); // 3: a missed sweep sends one
    expect(reminderStageFor('2026-12-10', today, OFFSETS)).toBe(7); // today
    expect(reminderStageFor('2026-12-09', today, OFFSETS)).toBe(EXPIRED_STAGE);
    expect(reminderStageFor(null, today, OFFSETS)).toBeNull();
    expect(reminderStageFor('2026-12-13', today, [])).toBeNull();
  });
});
