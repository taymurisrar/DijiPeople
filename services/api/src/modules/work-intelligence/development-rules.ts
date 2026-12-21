/*
 * DP-MASTER WP-12.S8. Who may decide a development plan or an application. Nothing is approved
 * automatically and nobody approves themselves: the employee's own manager decides, and HR
 * (development.manage) may override. Kept pure so the rule is tested without a database.
 */
export type ReviewActor = {
  employeeId: string | null;
  canManage: boolean;
};

export type ReviewSubject = {
  employeeId: string;
  managerEmployeeId: string | null;
};

export type ReviewVerdict =
  | { ok: true; via: 'MANAGER' | 'OVERRIDE' }
  | { ok: false; reason: 'SELF' | 'NOT_REVIEWER' };

export function reviewVerdict(
  actor: ReviewActor,
  subject: ReviewSubject,
): ReviewVerdict {
  if (actor.employeeId && actor.employeeId === subject.employeeId) {
    return { ok: false, reason: 'SELF' };
  }
  if (
    actor.employeeId &&
    subject.managerEmployeeId &&
    actor.employeeId === subject.managerEmployeeId
  ) {
    return { ok: true, via: 'MANAGER' };
  }
  if (actor.canManage) return { ok: true, via: 'OVERRIDE' };
  return { ok: false, reason: 'NOT_REVIEWER' };
}

export const PLAN_EDITABLE = ['DRAFT', 'REJECTED'] as const;
export const isPlanEditable = (status: string) =>
  (PLAN_EDITABLE as readonly string[]).includes(status);
