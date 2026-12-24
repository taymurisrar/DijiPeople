import type { Built } from "./labor-cost";

/*
 * WP-12.S4. Training assignments on the client. The API is the authority on who may assign,
 * review and see what; this holds the shapes, the labels and the validation that produces the
 * request bodies. A due date is a calendar day label, never an instant.
 */

export type AssignmentStatus = "ASSIGNED" | "IN_PROGRESS" | "SUBMITTED" | "COMPLETED" | "CANCELLED";

export const ASSIGNMENT_STATUS_LABELS: Record<AssignmentStatus, string> = {
  ASSIGNED: "Assigned",
  IN_PROGRESS: "In progress",
  SUBMITTED: "Awaiting approval",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};

export type AssignmentContent = {
  id: string;
  position: number;
  kind: "DOCUMENT" | "VIDEO_LINK" | "EXTERNAL_LINK";
  title: string;
  url: string | null;
  done: boolean;
};

export type TrainingAssignment = {
  id: string;
  courseId: string;
  courseKey: string;
  versionId: string;
  versionNumber: number;
  title: string;
  durationMinutes: number | null;
  employeeId: string;
  employeeName: string;
  status: AssignmentStatus;
  source: "MANUAL" | "RULE";
  isMandatory: boolean;
  countsAsWorkTime: boolean;
  requiresApproval: boolean;
  dueOn: string | null;
  overdue: boolean;
  submittedAt: string | null;
  completedAt: string | null;
  evidenceNote: string | null;
  claimedMinutes: number | null;
  rejectionReason: string | null;
  content: AssignmentContent[];
};

export type AssignmentList = {
  items: TrainingAssignment[];
  total: number;
  page: number;
  pageSize: number;
};

export type TrainingRule = {
  id: string;
  courseId: string;
  courseKey: string;
  name: string;
  roleKeys: string[];
  levelIds: string[];
  onlyJoinersFrom: string | null;
  dueInDays: number;
  isMandatory: boolean;
  countsAsWorkTime: boolean;
  requiresApproval: boolean;
  isActive: boolean;
  assignmentCount: number;
};

export const isOpenAssignment = (a: Pick<TrainingAssignment, "status">) =>
  a.status === "ASSIGNED" || a.status === "IN_PROGRESS";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar day: 2026-02-30 matches the shape but is not a day. */
export const isCalendarDay = (value: string) => {
  if (!DAY.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

export type AssignForm = {
  courseId: string;
  employeeIds: string[];
  dueOn: string;
  isMandatory: boolean;
  countsAsWorkTime: boolean;
};

export function buildAssignPayload(form: AssignForm): Built<{
  courseId: string;
  employeeIds: string[];
  dueOn?: string;
  isMandatory: boolean;
  countsAsWorkTime: boolean;
}> {
  if (!form.courseId) return { ok: false, message: "Choose a course." };
  if (form.employeeIds.length === 0) return { ok: false, message: "Choose at least one person." };
  if (form.employeeIds.length > 100) {
    return { ok: false, message: "Assign to at most 100 people at a time." };
  }
  if (form.dueOn && !isCalendarDay(form.dueOn)) {
    return { ok: false, message: "Enter the due date as a calendar date." };
  }
  return {
    ok: true,
    payload: {
      courseId: form.courseId,
      employeeIds: form.employeeIds,
      ...(form.dueOn ? { dueOn: form.dueOn } : {}),
      isMandatory: form.isMandatory,
      countsAsWorkTime: form.countsAsWorkTime,
    },
  };
}

export type SubmitForm = { evidenceNote: string; claimedMinutes: string };

export function buildSubmitPayload(
  form: SubmitForm,
  needsMinutes: boolean,
  allContentDone: boolean,
): Built<{ evidenceNote?: string; claimedMinutes?: number }> {
  const note = form.evidenceNote.trim();
  if (!allContentDone && !note) {
    return { ok: false, message: "Mark every item done, or describe your evidence." };
  }
  if (note.length > 2000) return { ok: false, message: "The note is longer than 2000 characters." };
  let claimedMinutes: number | undefined;
  if (needsMinutes) {
    claimedMinutes = Number(form.claimedMinutes);
    if (!Number.isInteger(claimedMinutes) || claimedMinutes < 1 || claimedMinutes > 1440) {
      return { ok: false, message: "Enter the minutes spent, from 1 to 1440." };
    }
  }
  return {
    ok: true,
    payload: { ...(note ? { evidenceNote: note } : {}), ...(claimedMinutes ? { claimedMinutes } : {}) },
  };
}

export type RuleForm = {
  courseId: string;
  name: string;
  roleKeys: string[];
  levelIds: string[];
  onlyJoinersFrom: string;
  dueInDays: string;
  isMandatory: boolean;
  countsAsWorkTime: boolean;
};

export function buildRulePayload(form: RuleForm) {
  const name = form.name.trim();
  if (!form.courseId) return { ok: false as const, message: "Choose a course." };
  if (name.length < 2) return { ok: false as const, message: "Enter a rule name." };
  if (form.roleKeys.length === 0 && form.levelIds.length === 0) {
    return { ok: false as const, message: "Choose at least one role or level." };
  }
  if (form.onlyJoinersFrom && !isCalendarDay(form.onlyJoinersFrom)) {
    return { ok: false as const, message: "Enter the joiner date as a calendar date." };
  }
  const days = Number(form.dueInDays);
  if (!Number.isInteger(days) || days < 0 || days > 365) {
    return { ok: false as const, message: "Days to finish is a whole number from 0 to 365." };
  }
  return {
    ok: true as const,
    payload: {
      courseId: form.courseId,
      name,
      roleKeys: form.roleKeys,
      levelIds: form.levelIds,
      ...(form.onlyJoinersFrom ? { onlyJoinersFrom: form.onlyJoinersFrom } : {}),
      dueInDays: days,
      isMandatory: form.isMandatory,
      countsAsWorkTime: form.countsAsWorkTime,
    },
  };
}
