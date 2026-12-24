/*
 * DP-MASTER WP-37.S2. The pure rules of the incident and corrective-action lifecycle, kept
 * apart from Prisma so they can be proven with hand-calculated cases.
 */
export type ActionStatus =
  | 'OPEN'
  | 'COMPLETED'
  | 'VERIFIED'
  | 'CLOSED'
  | 'CANCELLED';

/** Who may take each step is decided by the service; this is only which steps exist. */
const ACTION_TRANSITIONS: Record<ActionStatus, readonly ActionStatus[]> = {
  OPEN: ['COMPLETED', 'CANCELLED'],
  COMPLETED: ['VERIFIED', 'OPEN', 'CANCELLED'],
  VERIFIED: ['CLOSED', 'OPEN'],
  CLOSED: ['OPEN'],
  CANCELLED: [],
};

export function canTransitionAction(from: ActionStatus, to: ActionStatus) {
  return ACTION_TRANSITIONS[from].includes(to);
}

/** The first instant of the UTC day containing `at`. */
export function startOfUtcDay(at: Date) {
  return new Date(
    Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()),
  );
}

/**
 * An action is overdue only while the work itself is not done, and only once its whole due
 * day has passed. A completed action waiting for verification is not late: the owner did
 * their part, and a slow verifier must not make the owner look overdue.
 */
export function isActionOverdue(
  status: ActionStatus,
  dueDate: Date,
  now: Date,
) {
  return status === 'OPEN' && dueDate.getTime() < startOfUtcDay(now).getTime();
}

export type CloseFacts = {
  hasFindings: boolean;
  hasRootCause: boolean;
  actionStatuses: readonly ActionStatus[];
  noActionJustification?: string | null;
};

/** Every reason an incident cannot be closed yet. Empty means it can. */
export function incidentCloseBlockers(facts: CloseFacts): string[] {
  const blockers: string[] = [];
  if (!facts.hasFindings) blockers.push('FINDINGS_MISSING');
  if (!facts.hasRootCause) blockers.push('ROOT_CAUSE_MISSING');
  const open = facts.actionStatuses.filter(
    (s) => s !== 'CLOSED' && s !== 'CANCELLED',
  ).length;
  if (open > 0) blockers.push('ACTIONS_NOT_CLOSED');
  const closed = facts.actionStatuses.filter((s) => s === 'CLOSED').length;
  if (closed === 0 && !facts.noActionJustification?.trim()) {
    blockers.push('NO_CLOSED_ACTION_OR_JUSTIFICATION');
  }
  return blockers;
}

/** A manager may void only a not-yet-investigated, lower-severity report. */
export function managerMayVoid(
  status: string,
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL',
) {
  return status === 'REPORTED' && (severity === 'LOW' || severity === 'MEDIUM');
}

/** Verification must come from a different person than the one who did the work. */
export function isSelfVerification(
  ownerUserId: string | null,
  completedByUserId: string | null,
  verifierUserId: string,
) {
  return ownerUserId === verifierUserId || completedByUserId === verifierUserId;
}
