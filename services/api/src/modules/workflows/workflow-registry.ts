import { WorkflowActionType } from '@prisma/client';

/**
 * DP-MASTER WP-03.S6: the typed registry of workflow events and actions.
 *
 * Before this file the name of a workflow event ("LOAN_APPROVED",
 * "leave.request.approved.employee") was a string literal repeated by whichever
 * module emitted it, and the set of action types was implied by an `if` in the
 * runtime. A typo in either produced an event nobody could author a workflow
 * against and no compiler error. This is now the single place both are named:
 *
 *   - `WORKFLOW_EVENTS` names every business transition that raises a workflow
 *     event, who owns it, and whether its producer writes it durably inside its
 *     own transaction (`WIRED`) or still announces it after commit (`PENDING`,
 *     with the reason).
 *   - `WORKFLOW_ACTION_REGISTRY` is exhaustive over the `WorkflowActionType`
 *     enum, so adding an action type without describing it does not compile.
 *
 * `workflow-registry.spec.ts` ties the registry to the source: every producer
 * uses a registered event, every WIRED event has a producer that enqueues it in
 * its transaction, and every PENDING event says why.
 *
 * DURABLE MODE (owner decision, WP-03.S6): with WORKFLOW_EXECUTION_MODE=durable
 * the event is written in the producer's own transaction. A failed enqueue rolls
 * the business change back (the caller asked for a guarantee and must not be
 * told it has one); a failure after commit, in the outbox worker or in a send,
 * never touches the business record. That also applies to recruitment, and it
 * supersedes the WP-04.S1 best-effort behaviour for workflow events only: the
 * in-app and email notification rows remain best-effort.
 */

export type WorkflowEventStatus = 'WIRED' | 'PENDING';

export interface WorkflowEventDefinition {
  /** The code workflows are authored against and the outbox payload carries. */
  readonly eventKey: string;
  readonly moduleKey: string;
  /** The `relatedEntityType` of the record the transition happens to. */
  readonly entityType: string;
  readonly status: WorkflowEventStatus;
  /** Repo-relative path of the service that raises it. */
  readonly producer: string;
  /** Required while PENDING: why the producer is not yet transactional. */
  readonly pendingReason?: string;
}

export const WORKFLOW_EVENTS = {
  LEAVE_SUBMITTED_APPROVER: {
    eventKey: 'leave.request.submitted.approver',
    moduleKey: 'leave',
    entityType: 'leaveRequest',
    status: 'WIRED',
    producer: 'services/api/src/modules/leave/leave.service.ts',
  },
  LEAVE_APPROVED_EMPLOYEE: {
    eventKey: 'leave.request.approved.employee',
    moduleKey: 'leave',
    entityType: 'leaveRequest',
    status: 'WIRED',
    producer: 'services/api/src/modules/leave/leave.service.ts',
  },
  LEAVE_REJECTED_EMPLOYEE: {
    eventKey: 'leave.request.rejected.employee',
    moduleKey: 'leave',
    entityType: 'leaveRequest',
    status: 'WIRED',
    producer: 'services/api/src/modules/leave/leave.service.ts',
  },
  LOAN_APPROVAL_REQUESTED: {
    eventKey: 'LOAN_APPROVAL_REQUESTED',
    moduleKey: 'loan',
    entityType: 'loanRequest',
    status: 'WIRED',
    producer: 'services/api/src/modules/loans/loans.service.ts',
  },
  LOAN_APPROVED: {
    eventKey: 'LOAN_APPROVED',
    moduleKey: 'loan',
    entityType: 'loanRequest',
    status: 'WIRED',
    producer: 'services/api/src/modules/loans/loans.service.ts',
  },
  LOAN_REJECTED: {
    eventKey: 'LOAN_REJECTED',
    moduleKey: 'loan',
    entityType: 'loanRequest',
    status: 'WIRED',
    producer: 'services/api/src/modules/loans/loans.service.ts',
  },
  LOAN_SETTLED: {
    eventKey: 'LOAN_SETTLED',
    moduleKey: 'loan',
    entityType: 'loanRequest',
    status: 'WIRED',
    producer: 'services/api/src/modules/loans/loans.service.ts',
  },
  CLAIM_APPROVAL_REQUESTED: {
    eventKey: 'CLAIM_APPROVAL_REQUESTED',
    moduleKey: 'claim',
    entityType: 'claimRequest',
    status: 'WIRED',
    producer: 'services/api/src/modules/claims/claims.service.ts',
  },
  CLAIM_APPROVED: {
    eventKey: 'CLAIM_APPROVED',
    moduleKey: 'claim',
    entityType: 'claimRequest',
    status: 'WIRED',
    producer: 'services/api/src/modules/claims/claims.service.ts',
  },
  CLAIM_REJECTED: {
    eventKey: 'CLAIM_REJECTED',
    moduleKey: 'claim',
    entityType: 'claimRequest',
    status: 'WIRED',
    producer: 'services/api/src/modules/claims/claims.service.ts',
  },
  RECRUITMENT_STAGE_CHANGED: {
    eventKey: 'recruitment.application.stage.changed',
    moduleKey: 'recruitment',
    entityType: 'application',
    status: 'WIRED',
    producer: 'services/api/src/modules/recruitment/recruitment.service.ts',
  },

  // ---- PENDING: raised after commit only -------------------------------
  TIMESHEET_APPROVAL_REQUEST: {
    eventKey: 'TIMESHEET_APPROVAL_REQUEST',
    moduleKey: 'timesheet',
    entityType: 'timesheetWeek',
    status: 'WIRED',
    producer:
      'services/api/src/modules/timesheets/timesheet-workflow.service.ts',
  },
  TIMESHEET_REJECTED: {
    eventKey: 'TIMESHEET_REJECTED',
    moduleKey: 'timesheet',
    entityType: 'timesheetWeek',
    status: 'WIRED',
    producer:
      'services/api/src/modules/timesheets/timesheet-workflow.service.ts',
  },
  TIMESHEET_CORRECTION_REQUESTED: {
    // Same catalog code as TIMESHEET_REJECTED: the whole timesheet is returned
    // for correction, a different transition on a different record.
    eventKey: 'TIMESHEET_REJECTED',
    moduleKey: 'timesheet',
    entityType: 'timesheet',
    status: 'WIRED',
    producer:
      'services/api/src/modules/timesheets/timesheet-workflow.service.ts',
  },
  TIMESHEET_REOPENED: {
    eventKey: 'TIMESHEET_REOPENED',
    moduleKey: 'timesheet',
    entityType: 'timesheetWeek',
    status: 'WIRED',
    producer:
      'services/api/src/modules/timesheets/timesheet-workflow.service.ts',
  },
  TIMESHEET_PAYROLL_EXPORTED: {
    eventKey: 'TIMESHEET_PAYROLL_EXPORTED',
    moduleKey: 'timesheet',
    entityType: 'timesheetPayrollHandoff',
    status: 'WIRED',
    producer:
      'services/api/src/modules/timesheets/timesheet-workflow.service.ts',
  },
  TIMESHEET_APPROVAL_ESCALATION: {
    eventKey: 'TIMESHEET_APPROVAL_ESCALATION',
    moduleKey: 'timesheet',
    entityType: 'timesheetWeek',
    status: 'PENDING',
    producer: 'services/api/src/modules/timesheets/timesheet-jobs.service.ts',
    pendingReason:
      'A scheduled sweep (timesheet-jobs.service.ts) that reads state and announces; it makes no domain write, so there is no transaction for an event to be atomic with. Making it durable means a per-week-per-run dedup identity, not a transaction seam.',
  },
  TIMESHEET_SUBMISSION_REMINDER: {
    eventKey: 'TIMESHEET_SUBMISSION_REMINDER',
    moduleKey: 'timesheet',
    entityType: 'timesheetWeek',
    status: 'PENDING',
    producer: 'services/api/src/modules/timesheets/timesheet-jobs.service.ts',
    pendingReason:
      'A scheduled sweep (timesheet-jobs.service.ts) that reads state and announces; it makes no domain write, so there is no transaction for an event to be atomic with. Making it durable means a per-week-per-run dedup identity, not a transaction seam.',
  },
  ATTENDANCE_CORRECTION_SUBMITTED_APPROVER: {
    eventKey: 'attendance.correction.submitted.approver',
    moduleKey: 'attendance',
    entityType: 'attendanceCorrectionRequest',
    status: 'WIRED',
    producer: 'services/api/src/modules/attendance/attendance.service.ts',
  },
  ATTENDANCE_CORRECTION_APPROVED_EMPLOYEE: {
    eventKey: 'attendance.correction.approved.employee',
    moduleKey: 'attendance',
    entityType: 'attendanceCorrectionRequest',
    status: 'WIRED',
    producer: 'services/api/src/modules/attendance/attendance.service.ts',
  },
  ATTENDANCE_CORRECTION_REJECTED_EMPLOYEE: {
    eventKey: 'attendance.correction.rejected.employee',
    moduleKey: 'attendance',
    entityType: 'attendanceCorrectionRequest',
    status: 'WIRED',
    producer: 'services/api/src/modules/attendance/attendance.service.ts',
  },
  ATTENDANCE_CORRECTION_CANCELLED_APPROVER: {
    eventKey: 'attendance.correction.cancelled.approver',
    moduleKey: 'attendance',
    entityType: 'attendanceCorrectionRequest',
    status: 'WIRED',
    producer: 'services/api/src/modules/attendance/attendance.service.ts',
  },
  ATTENDANCE_CORRECTION_UPDATED_EMPLOYEE: {
    eventKey: 'attendance.correction.updated.employee',
    moduleKey: 'attendance',
    entityType: 'attendanceCorrectionRequest',
    status: 'PENDING',
    producer: 'services/api/src/modules/attendance/attendance.service.ts',
    pendingReason:
      'Raised after a manual attendance entry edit made by a single non-transactional repository call (updateAttendanceEntry) on the hot check-in/out path. There is no transaction to join; wrapping the write would restructure that path and needs its own attendance slice and regression run.',
  },
  ATTENDANCE_EXCEPTION_DETECTED_MANAGER: {
    eventKey: 'attendance.exception.detected.manager',
    moduleKey: 'attendance',
    entityType: 'attendanceRecord',
    status: 'PENDING',
    producer: 'services/api/src/modules/attendance/attendance.service.ts',
    pendingReason:
      'Raised from check-in, manual create and manual update, all single non-transactional repository writes, and up to twice for one entry with no stable transition identity (the same late check-in can be announced again by a later edit). Needs a per-entry-per-exception identity and a transaction around the attendance write path first.',
  },
  EMPLOYEE_DOCUMENT_UPLOADED_HR: {
    eventKey: 'employee.document.uploaded.hr',
    moduleKey: 'employee',
    entityType: 'employeeDocument',
    status: 'WIRED',
    producer: 'services/api/src/modules/employees/employee-profiles.service.ts',
  },
  EMPLOYEE_DOCUMENT_EXPIRING_EMPLOYEE: {
    eventKey: 'employee.document.expiring.employee',
    moduleKey: 'employee',
    entityType: 'employeeDocument',
    status: 'PENDING',
    producer: 'services/api/src/modules/employees/employee-profiles.service.ts',
    pendingReason:
      'Raised by an expiry sweep that reads state and announces; it makes no domain write, so there is no transaction for an event to be atomic with.',
  },
  ONBOARDING_TASK_ASSIGNED: {
    eventKey: 'employee.onboarding.task.assigned',
    moduleKey: 'employee',
    entityType: 'onboardingTask',
    status: 'WIRED',
    producer: 'services/api/src/modules/onboarding/onboarding.service.ts',
  },
  CERTIFICATION_EXPIRY_REMINDER: {
    eventKey: 'certification.expiry.reminder',
    moduleKey: 'certification',
    entityType: 'employeeCertification',
    status: 'WIRED',
    producer:
      'services/api/src/modules/work-intelligence/certifications-sweep.service.ts',
  },
  TRAINING_ASSIGNMENT_REMINDER: {
    eventKey: 'training.assignment.reminder',
    moduleKey: 'training',
    entityType: 'trainingAssignment',
    status: 'WIRED',
    producer:
      'services/api/src/modules/work-intelligence/training-sweep.service.ts',
  },
  ACCESS_REQUEST_SUBMITTED: {
    eventKey: 'access.request.submitted',
    moduleKey: 'work',
    entityType: 'accessRequest',
    status: 'WIRED',
    producer: 'services/api/src/modules/work-items/access-requests.service.ts',
  },
  ACCESS_REQUEST_APPROVED: {
    eventKey: 'access.request.approved',
    moduleKey: 'work',
    entityType: 'accessRequest',
    status: 'WIRED',
    producer: 'services/api/src/modules/work-items/access-requests.service.ts',
  },
  ACCESS_REQUEST_REJECTED: {
    eventKey: 'access.request.rejected',
    moduleKey: 'work',
    entityType: 'accessRequest',
    status: 'WIRED',
    producer: 'services/api/src/modules/work-items/access-requests.service.ts',
  },
  ACCESS_REQUEST_PROVISIONED: {
    eventKey: 'access.request.provisioned',
    moduleKey: 'work',
    entityType: 'accessRequest',
    status: 'WIRED',
    producer: 'services/api/src/modules/work-items/access-requests.service.ts',
  },
  ACCESS_REQUEST_REVOKED: {
    eventKey: 'access.request.revoked',
    moduleKey: 'work',
    entityType: 'accessRequest',
    status: 'WIRED',
    producer: 'services/api/src/modules/work-items/access-requests.service.ts',
  },
  CLEARANCE_COMPLETED: {
    eventKey: 'clearance.completed',
    moduleKey: 'work',
    entityType: 'clearanceCase',
    status: 'WIRED',
    producer: 'services/api/src/modules/work-items/clearance.service.ts',
  },
  WORK_ASSET_WARRANTY_EXPIRING: {
    eventKey: 'work.asset.warranty.expiring',
    moduleKey: 'work',
    entityType: 'workAsset',
    status: 'WIRED',
    producer: 'services/api/src/modules/work-items/work-asset-care.service.ts',
  },
  WORK_ASSET_MAINTENANCE_DUE: {
    eventKey: 'work.asset.maintenance.due',
    moduleKey: 'work',
    entityType: 'workAssetMaintenance',
    status: 'WIRED',
    producer: 'services/api/src/modules/work-items/work-asset-care.service.ts',
  },
  WORK_ASSET_REPORT_FILED: {
    eventKey: 'work.asset.report.filed',
    moduleKey: 'work',
    entityType: 'workAssetReport',
    status: 'WIRED',
    producer: 'services/api/src/modules/work-items/work-asset-care.service.ts',
  },
  WORK_ASSET_RETURN_REQUESTED: {
    eventKey: 'work.asset.return.requested',
    moduleKey: 'work',
    entityType: 'workAssetAssignment',
    status: 'WIRED',
    producer:
      'services/api/src/modules/work-items/work-asset-holder.service.ts',
  },
} as const satisfies Record<string, WorkflowEventDefinition>;

export type WorkflowEventId = keyof typeof WORKFLOW_EVENTS;

export type WiredWorkflowEventId = {
  [K in WorkflowEventId]: (typeof WORKFLOW_EVENTS)[K]['status'] extends 'WIRED'
    ? K
    : never;
}[WorkflowEventId];

/** The event codes whose producers write durably inside their transaction. */
export type WiredWorkflowEventKey =
  (typeof WORKFLOW_EVENTS)[WiredWorkflowEventId]['eventKey'];

export interface WorkflowTransitionInput {
  tenantId: string;
  actorUserId: string | null;
  relatedEntityId: string;
  /** Stable identity of this transition: a replay of it collapses to one event. */
  transitionId: string;
  relatedRecordNumber?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface WiredWorkflowEvent extends WorkflowTransitionInput {
  eventKey: WiredWorkflowEventKey;
  moduleKey: string;
  relatedEntityType: string;
}

/**
 * Build the event for a registered, WIRED transition. Producers call this
 * instead of spelling the event code, module and entity type themselves; the
 * same object is handed to the in-transaction enqueue and to the post-commit
 * `emit`, so the two are the same event by construction.
 */
export function buildWiredWorkflowEvent(
  id: WiredWorkflowEventId,
  input: WorkflowTransitionInput,
): WiredWorkflowEvent {
  const definition = WORKFLOW_EVENTS[id];
  return {
    ...input,
    eventKey: definition.eventKey,
    moduleKey: definition.moduleKey,
    relatedEntityType: definition.entityType,
  };
}

/** `<transition>:<discriminator>`, the one shape every producer uses. */
export function workflowTransitionId(
  transition: string,
  discriminator: string | number | Date,
): string {
  const value =
    discriminator instanceof Date ? discriminator.getTime() : discriminator;
  return `${transition}:${value}`;
}

export interface WorkflowActionDefinition {
  readonly label: string;
  /** Runs from the durable outbox after the originating commit. */
  readonly stage: 'AFTER_COMMIT_DURABLE';
  /** False: never allowed to run inside the originating transaction. */
  readonly transactionSafe: boolean;
  /** Needs an authored recipient/template configuration to be valid. */
  readonly sendsMessages: boolean;
}

/** Exhaustive over the Prisma enum: a new action type must be described here. */
export const WORKFLOW_ACTION_REGISTRY: Record<
  WorkflowActionType,
  WorkflowActionDefinition
> = {
  [WorkflowActionType.SEND_EMAIL]: {
    label: 'Send email',
    stage: 'AFTER_COMMIT_DURABLE',
    transactionSafe: false,
    sendsMessages: true,
  },
};

export function isRegisteredWorkflowAction(
  type: unknown,
): type is WorkflowActionType {
  return (
    typeof type === 'string' &&
    Object.keys(WORKFLOW_ACTION_REGISTRY).includes(type)
  );
}
