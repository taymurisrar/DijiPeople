import {
  daysBetween,
  dueLabelFrom,
  reminderKindFor,
  isOverdue,
  isRealDay,
  startsAtFor,
} from './training-dates';

describe('training due-date arithmetic', () => {
  it('counts whole calendar days across a month end and a leap day', () => {
    expect(daysBetween('2028-02-27', '2028-03-01')).toBe(3);
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
    expect(daysBetween('2026-12-05', '2026-12-01')).toBe(-4);
  });

  it('picks the reminder by days left', () => {
    const today = '2026-12-10';
    expect(reminderKindFor('2026-12-14', today)).toBeNull(); // 4 days
    expect(reminderKindFor('2026-12-13', today)).toBe('DUE_SOON'); // 3 days
    expect(reminderKindFor('2026-12-11', today)).toBe('DUE_SOON');
    expect(reminderKindFor('2026-12-10', today)).toBe('DUE_TODAY');
    expect(reminderKindFor('2026-12-09', today)).toBe('OVERDUE');
    expect(reminderKindFor(null, today)).toBeNull();
  });

  it('overdue only after the due day has ended', () => {
    expect(isOverdue('2026-12-10', '2026-12-10')).toBe(false);
    expect(isOverdue('2026-12-10', '2026-12-11')).toBe(true);
  });

  it('reads "today" in the tenant zone, not UTC', () => {
    // 2026-12-05T20:00Z is already the 6th in Karachi (UTC+5) and still the 5th in New York.
    const ms = Date.parse('2026-12-05T20:00:00Z');
    expect(dueLabelFrom(ms, 'Asia/Karachi', 2)).toBe('2026-12-08');
    expect(dueLabelFrom(ms, 'America/New_York', 2)).toBe('2026-12-07');
    expect(dueLabelFrom(ms, 'UTC', 0)).toBe('2026-12-05');
  });

  it('refuses a day that matches the shape but does not exist', () => {
    expect(isRealDay('2026-12-14')).toBe(true);
    expect(isRealDay('2028-02-29')).toBe(true);
    expect(isRealDay('2027-02-29')).toBe(false);
    expect(isRealDay('2026-02-30')).toBe(false);
    expect(isRealDay('2026-13-01')).toBe(false);
  });

  it('back-computes an interval start from its end', () => {
    const end = new Date('2026-12-05T10:00:00Z');
    expect(startsAtFor(end, 90).toISOString()).toBe('2026-12-05T08:30:00.000Z');
  });
});
