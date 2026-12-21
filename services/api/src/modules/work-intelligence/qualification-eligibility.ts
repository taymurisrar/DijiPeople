import type { CertificateState } from './certification-dates';

/*
 * WP-12.S7. Whether a person meets one requirement, as a pure function of what they hold.
 * A certificate counts only while it is verified and not past its expiry day (VALID or
 * EXPIRING); a pending, expired, revoked or renewed-away one does not. A course counts when an
 * assignment of it is COMPLETED. When nothing qualifies the reason names the nearest miss so
 * the person knows what to do: a pending certificate is closer than an expired one, which is
 * closer than a revoked one.
 */
export type MissReason =
  | 'MISSING'
  | 'NOT_VERIFIED'
  | 'EXPIRED'
  | 'REVOKED'
  | 'NOT_COMPLETED';

export type Verdict = { met: true } | { met: false; reason: MissReason };

export function certificateVerdict(
  states: readonly CertificateState[],
): Verdict {
  if (states.some((s) => s === 'VALID' || s === 'EXPIRING')) {
    return { met: true };
  }
  if (states.includes('PENDING')) return { met: false, reason: 'NOT_VERIFIED' };
  if (states.includes('EXPIRED')) return { met: false, reason: 'EXPIRED' };
  if (states.includes('REVOKED')) return { met: false, reason: 'REVOKED' };
  return { met: false, reason: 'MISSING' };
}

const OPEN_ASSIGNMENT = ['ASSIGNED', 'IN_PROGRESS', 'SUBMITTED'];

export function courseVerdict(statuses: readonly string[]): Verdict {
  if (statuses.includes('COMPLETED')) return { met: true };
  if (statuses.some((s) => OPEN_ASSIGNMENT.includes(s))) {
    return { met: false, reason: 'NOT_COMPLETED' };
  }
  return { met: false, reason: 'MISSING' };
}

export const REASON_LABELS: Record<MissReason, string> = {
  MISSING: 'not held',
  NOT_VERIFIED: 'awaiting verification',
  EXPIRED: 'expired',
  REVOKED: 'revoked',
  NOT_COMPLETED: 'not completed',
};
