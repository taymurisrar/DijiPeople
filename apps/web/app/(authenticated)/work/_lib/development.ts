/*
 * WP-12.S8. Development plans and internal opportunities on the client. The API decides who may
 * draft, review or publish and refuses a self-decision; this holds the shapes, labels and the
 * payload checks that give a person a reason before the request is sent.
 */
export type PlanStatus = "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED" | "ARCHIVED";
export type ApplicationStatus = "APPLIED" | "APPROVED" | "DECLINED" | "WITHDRAWN";

export const PLAN_STATUS_LABELS: Record<PlanStatus, string> = {
  DRAFT: "Draft",
  SUBMITTED: "Awaiting review",
  APPROVED: "Approved",
  REJECTED: "Sent back",
  ARCHIVED: "Archived",
};

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  APPLIED: "Awaiting decision",
  APPROVED: "Approved",
  DECLINED: "Declined",
  WITHDRAWN: "Withdrawn",
};

export type PlanItem = {
  id: string;
  title: string;
  courseId: string | null;
  courseTitle: string | null;
  certificationTypeId: string | null;
  certificationTypeName: string | null;
  targetDate: string | null;
};

export type Plan = {
  id: string;
  employeeId: string;
  employeeName: string;
  title: string;
  goal: string | null;
  status: PlanStatus;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  mine: boolean;
  canEdit: boolean;
  canReview: boolean;
  items: PlanItem[];
};

export type Opportunity = {
  id: string;
  title: string;
  description: string | null;
  queueId: string | null;
  queueName: string | null;
  closesOn: string | null;
  status: "OPEN" | "CLOSED";
  applicationCount: number;
  myApplicationStatus: ApplicationStatus | null;
};

export type Application = {
  id: string;
  opportunityId: string;
  opportunityTitle: string;
  employeeId: string;
  employeeName: string;
  status: ApplicationStatus;
  note: string | null;
  reviewNote: string | null;
  mine: boolean;
  canReview: boolean;
};

export type StepForm = { title: string; link: string; targetDate: string };
export const NO_LINK = "none";

/** "course:<id>" or "type:<id>" from a step's link choice. */
export function linkFields(link: string) {
  if (link.startsWith("course:")) return { courseId: link.slice(7) };
  if (link.startsWith("type:")) return { certificationTypeId: link.slice(5) };
  return {};
}

export function stepFromItem(i: PlanItem): StepForm {
  return {
    title: i.title,
    link: i.courseId ? `course:${i.courseId}` : i.certificationTypeId ? `type:${i.certificationTypeId}` : NO_LINK,
    targetDate: i.targetDate ?? "",
  };
}

export function buildPlanPayload(form: { title: string; goal: string; steps: readonly StepForm[] }) {
  if (form.title.trim().length < 2) return { ok: false as const, message: "Give the plan a title." };
  for (const [index, step] of form.steps.entries()) {
    if (step.title.trim().length < 2) {
      return { ok: false as const, message: `Give step ${index + 1} a title.` };
    }
  }
  return {
    ok: true as const,
    payload: {
      title: form.title.trim(),
      ...(form.goal.trim() ? { goal: form.goal.trim() } : {}),
      items: form.steps.map((s) => ({
        title: s.title.trim(),
        ...linkFields(s.link),
        ...(s.targetDate ? { targetDate: s.targetDate } : {}),
      })),
    },
  };
}

export function buildReviewPayload(decision: "APPROVE" | "REJECT", note: string) {
  if (decision === "REJECT" && !note.trim()) return { ok: false as const, message: "Say why it is being sent back." };
  return { ok: true as const, payload: { decision, ...(note.trim() ? { note: note.trim() } : {}) } };
}

export function buildOpportunityPayload(form: { title: string; description: string; queueId: string; closesOn: string }) {
  if (form.title.trim().length < 2) return { ok: false as const, message: "Give the opportunity a title." };
  return {
    ok: true as const,
    payload: {
      title: form.title.trim(),
      ...(form.description.trim() ? { description: form.description.trim() } : {}),
      ...(form.queueId ? { queueId: form.queueId } : {}),
      ...(form.closesOn ? { closesOn: form.closesOn } : {}),
    },
  };
}
