import { shiftLabel, zoneDayKey } from './work-zone';

/*
 * DP-MASTER WP-12.S4. Due-date arithmetic for training assignments, in whole calendar days in
 * the tenant's zone. A due date is a calendar day (no time), so "today" is the tenant's day,
 * never the server's: an assignment due on the 5th is still due at 23:30 on the 5th in
 * Karachi even when it is already the 6th in UTC.
 */
export const REMINDER_KINDS = ['DUE_SOON', 'DUE_TODAY', 'OVERDUE'] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

/** How many days before the due day the first reminder is sent. */
export const DUE_SOON_DAYS = 3;

const DAY_MS = 86_400_000;

/** Whole days from `from` to `to` (both YYYY-MM-DD); negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) /
      DAY_MS,
  );
}

/** The due day for an assignment made today with `dueInDays` to complete it. */
export function dueLabelFrom(
  nowMs: number,
  zone: string,
  dueInDays: number,
): string {
  return shiftLabel(zoneDayKey(nowMs, zone), dueInDays);
}

/** The single reminder that is due now, or null. Past-due always yields OVERDUE. */
export function reminderKindFor(
  dueLabel: string | null,
  todayLabel: string,
): ReminderKind | null {
  if (!dueLabel) return null;
  const left = daysBetween(todayLabel, dueLabel);
  if (left < 0) return 'OVERDUE';
  if (left === 0) return 'DUE_TODAY';
  if (left <= DUE_SOON_DAYS) return 'DUE_SOON';
  return null;
}

export const isOverdue = (dueLabel: string | null, todayLabel: string) =>
  dueLabel !== null && daysBetween(todayLabel, dueLabel) < 0;

/** Minutes between two instants, as the interval a work-time entry records. */
export function startsAtFor(endsAt: Date, minutes: number): Date {
  return new Date(endsAt.getTime() - minutes * 60_000);
}

/** A real calendar day: the DTO shape accepts 2026-02-30, which is not one. */
export function isRealDay(label: string): boolean {
  const d = new Date(`${label}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === label;
}

export const toDateColumn = (label: string) =>
  new Date(`${label}T00:00:00.000Z`);
export const fromDateColumn = (d: Date | null) =>
  d ? d.toISOString().slice(0, 10) : null;
