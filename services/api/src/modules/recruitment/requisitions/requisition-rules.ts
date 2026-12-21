/*
 * DP-MASTER WP-07.S1. The rules of a hiring requisition that need no database, kept pure so each is
 * tested - and mutation-tested - on its own. Who decides, what may be edited, and whether a headcount
 * fits its budget. Nothing here approves anything automatically.
 *
 * Default decisions (reversible, recorded in the slice record):
 *  - the approver is the hiring manager's own manager; HR (requisitions:MANAGE) may override;
 *  - the budget is per department per period, and a requisition counts against the budget whose
 *    period holds its needed-by date;
 *  - a department with no budget for that period has a headcount of zero, so approving needs the
 *    explicit exception.
 */
export type DecisionActor = {
  userId: string;
  employeeId: string | null;
  canManage: boolean;
};

export type DecisionSubject = {
  requestedById: string;
  hiringManagerEmployeeId: string;
  /** The hiring manager's own manager; null when the hiring manager has none. */
  approverEmployeeId: string | null;
};

export type DecisionVerdict =
  | { ok: true; via: 'LINE' | 'OVERRIDE' }
  | { ok: false; reason: 'SELF' | 'NOT_APPROVER' };

export function decisionVerdict(
  actor: DecisionActor,
  subject: DecisionSubject,
): DecisionVerdict {
  // Nobody decides their own request, whatever else they hold - not the requester, not the person
  // the position reports to the hiring manager of.
  if (
    actor.userId === subject.requestedById ||
    (actor.employeeId !== null &&
      actor.employeeId === subject.hiringManagerEmployeeId)
  ) {
    return { ok: false, reason: 'SELF' };
  }
  if (
    actor.employeeId !== null &&
    subject.approverEmployeeId !== null &&
    actor.employeeId === subject.approverEmployeeId
  ) {
    return { ok: true, via: 'LINE' };
  }
  if (actor.canManage) return { ok: true, via: 'OVERRIDE' };
  return { ok: false, reason: 'NOT_APPROVER' };
}

export const REQUISITION_EDITABLE = ['DRAFT', 'REJECTED'] as const;
export const isRequisitionEditable = (status: string) =>
  (REQUISITION_EDITABLE as readonly string[]).includes(status);

export type BudgetVerdict =
  | { fits: true; remaining: number }
  | { fits: false; over: number; remaining: number };

/**
 * Whether `requested` more people fit. `approvedHeadcount` is null when the department has no budget
 * for the period, which is a ceiling of zero. `alreadyApproved` is the headcount of the other approved
 * requisitions counted against the same budget.
 */
export function budgetVerdict(
  approvedHeadcount: number | null,
  alreadyApproved: number,
  requested: number,
): BudgetVerdict {
  const ceiling = approvedHeadcount ?? 0;
  const remaining = ceiling - alreadyApproved;
  if (requested <= remaining)
    return { fits: true, remaining: remaining - requested };
  return { fits: false, over: requested - remaining, remaining };
}
