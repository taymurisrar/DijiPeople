import { daysBetween } from './training-dates';

/*
 * DP-MASTER WP-12.S6. Calendar arithmetic for certificates, in whole days in the tenant zone.
 * An expiry is a calendar day: a certificate that expires on the 5th is valid all of the 5th and
 * expired from the 6th, in the tenant's zone, never the server's.
 */
export type CertificateState =
  | 'PENDING'
  | 'VALID'
  | 'EXPIRING'
  | 'EXPIRED'
  | 'REVOKED'
  | 'SUPERSEDED';

/** The reminder stage meaning "has expired". */
export const EXPIRED_STAGE = -1;

/** `label` plus whole calendar months, clamped to the month's last day (31 Jan + 1 = 28 Feb). */
export function addMonths(label: string, months: number): string {
  const [y, m, d] = label.split('-').map(Number);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = index % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(d, last);
  return `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function certificateState(input: {
  verification: 'PENDING' | 'VERIFIED' | 'REVOKED';
  supersededAt: Date | null;
  expiresOn: string | null;
  todayLabel: string;
  offsets: readonly number[];
}): CertificateState {
  if (input.verification === 'REVOKED') return 'REVOKED';
  if (input.supersededAt) return 'SUPERSEDED';
  if (input.verification === 'PENDING') return 'PENDING';
  if (!input.expiresOn) return 'VALID';
  const left = daysBetween(input.todayLabel, input.expiresOn);
  if (left < 0) return 'EXPIRED';
  const widest = input.offsets.length ? Math.max(...input.offsets) : 0;
  return left <= widest ? 'EXPIRING' : 'VALID';
}

/**
 * The one reminder stage that is due now: the closest offset still ahead (the smallest offset
 * that is at least the days left), or EXPIRED_STAGE once past. A sweep that was down for a while
 * therefore sends one accurate reminder, never a burst for every stage it missed.
 */
export function reminderStageFor(
  expiresOn: string | null,
  todayLabel: string,
  offsets: readonly number[],
): number | null {
  if (!expiresOn) return null;
  const left = daysBetween(todayLabel, expiresOn);
  if (left < 0) return EXPIRED_STAGE;
  const ahead = offsets.filter((o) => o >= left).sort((a, b) => a - b);
  return ahead.length ? ahead[0] : null;
}
