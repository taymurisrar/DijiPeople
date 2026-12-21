/*
 * WP-07.S1. Hiring requisitions on the client. The API decides who may raise, decide or open a
 * position and refuses a self-decision; this holds the shapes, labels and the payload checks that
 * give a person a reason before the request is sent.
 */
export type RequisitionStatus = "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED" | "CANCELLED";

export const REQUISITION_STATUS_LABELS: Record<RequisitionStatus, string> = {
  DRAFT: "Draft",
  SUBMITTED: "Awaiting approval",
  APPROVED: "Approved",
  REJECTED: "Sent back",
  CANCELLED: "Cancelled",
};

export const REQUISITION_ACTION_LABELS: Record<string, string> = {
  SUBMITTED: "Submitted",
  APPROVED: "Approved",
  APPROVED_WITH_EXCEPTION: "Approved past the budget",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
  OPENING_CREATED: "Opening created",
};

export type RequisitionEvent = {
  id: string;
  version: number;
  action: string;
  note: string | null;
  createdAt: string;
};

export type Requisition = {
  id: string;
  positionTitle: string;
  headcount: number;
  departmentId: string;
  departmentName: string;
  site: string | null;
  neededBy: string | null;
  budgetBandMin: string | null;
  budgetBandMax: string | null;
  justification: string;
  hiringManagerName: string;
  status: RequisitionStatus;
  approvalVersion: number;
  decisionNote: string | null;
  exceptionApproved: boolean;
  opening: { id: string; title: string } | null;
  mine: boolean;
  canEdit: boolean;
  canCancel: boolean;
  canDecide: boolean;
  canCreateOpening: boolean;
  history: RequisitionEvent[];
};

export type Budget = {
  id: string;
  departmentId: string;
  departmentName: string;
  periodStart: string | null;
  periodEnd: string | null;
  approvedHeadcount: number;
  usedHeadcount: number;
};

export type RequisitionForm = {
  positionTitle: string;
  headcount: string;
  departmentId: string;
  neededBy: string;
  site: string;
  justification: string;
  budgetBandMin: string;
  budgetBandMax: string;
};

export const EMPTY_FORM: RequisitionForm = {
  positionTitle: "",
  headcount: "1",
  departmentId: "",
  neededBy: "",
  site: "",
  justification: "",
  budgetBandMin: "",
  budgetBandMax: "",
};

export function formFromRequisition(r: Requisition): RequisitionForm {
  return {
    positionTitle: r.positionTitle,
    headcount: String(r.headcount),
    departmentId: r.departmentId,
    neededBy: r.neededBy ?? "",
    site: r.site ?? "",
    justification: r.justification,
    budgetBandMin: r.budgetBandMin ?? "",
    budgetBandMax: r.budgetBandMax ?? "",
  };
}

export function buildRequisitionPayload(form: RequisitionForm) {
  if (form.positionTitle.trim().length < 2) return { ok: false as const, message: "Name the position." };
  const headcount = Number(form.headcount);
  if (!Number.isInteger(headcount) || headcount < 1) return { ok: false as const, message: "Headcount must be a whole number of at least 1." };
  if (!form.departmentId) return { ok: false as const, message: "Choose the department." };
  if (!form.neededBy) return { ok: false as const, message: "Say when the position is needed." };
  if (form.justification.trim().length < 5) return { ok: false as const, message: "Give the justification." };
  const min = form.budgetBandMin.trim() === "" ? undefined : Number(form.budgetBandMin);
  const max = form.budgetBandMax.trim() === "" ? undefined : Number(form.budgetBandMax);
  if ((min !== undefined && !(min >= 0)) || (max !== undefined && !(max >= 0))) {
    return { ok: false as const, message: "The budget band must be a positive amount." };
  }
  if (min !== undefined && max !== undefined && min > max) {
    return { ok: false as const, message: "The band minimum cannot be above the maximum." };
  }
  return {
    ok: true as const,
    payload: {
      positionTitle: form.positionTitle.trim(),
      headcount,
      departmentId: form.departmentId,
      neededBy: form.neededBy,
      justification: form.justification.trim(),
      ...(form.site.trim() ? { site: form.site.trim() } : {}),
      ...(min !== undefined ? { budgetBandMin: min } : {}),
      ...(max !== undefined ? { budgetBandMax: max } : {}),
    },
  };
}

export function buildDecisionPayload(decision: "APPROVE" | "REJECT", note: string, approveException: boolean) {
  if (decision === "REJECT" && !note.trim()) return { ok: false as const, message: "Say why it is being sent back." };
  if (approveException && !note.trim()) return { ok: false as const, message: "Say why it is approved past the budget." };
  return {
    ok: true as const,
    payload: {
      decision,
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(approveException ? { approveException: true } : {}),
    },
  };
}

export function buildBudgetPayload(form: { departmentId: string; periodStart: string; periodEnd: string; approvedHeadcount: string }) {
  if (!form.departmentId) return { ok: false as const, message: "Choose the department." };
  if (!form.periodStart || !form.periodEnd) return { ok: false as const, message: "Give the period." };
  if (form.periodEnd < form.periodStart) return { ok: false as const, message: "The period ends before it starts." };
  const approvedHeadcount = Number(form.approvedHeadcount);
  if (!Number.isInteger(approvedHeadcount) || approvedHeadcount < 0) {
    return { ok: false as const, message: "Headcount must be a whole number." };
  }
  return {
    ok: true as const,
    payload: {
      departmentId: form.departmentId,
      periodStart: form.periodStart,
      periodEnd: form.periodEnd,
      approvedHeadcount,
    },
  };
}
