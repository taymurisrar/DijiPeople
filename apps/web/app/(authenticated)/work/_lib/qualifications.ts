/*
 * WP-12.S7. Qualification requirements and eligibility on the client. The API decides who may
 * define a requirement and refuses the assignment; this holds the shapes and labels.
 */
export type SubjectKind = "CERTIFICATION_TYPE" | "TRAINING_COURSE";
export type MissReason = "MISSING" | "NOT_VERIFIED" | "EXPIRED" | "REVOKED" | "NOT_COMPLETED";

export const SUBJECT_KIND_LABELS: Record<SubjectKind, string> = {
  CERTIFICATION_TYPE: "Certificate",
  TRAINING_COURSE: "Course",
};

export const MISS_LABELS: Record<MissReason, string> = {
  MISSING: "Not held",
  NOT_VERIFIED: "Awaiting verification",
  EXPIRED: "Expired",
  REVOKED: "Revoked",
  NOT_COMPLETED: "Not completed",
};

export type Requirement = {
  id: string;
  queueId: string;
  queueName: string;
  subjectKind: SubjectKind;
  subjectId: string;
  subjectName: string;
  isActive: boolean;
};

export type EligibilityRow = {
  requirementId: string;
  queueId: string;
  queueName: string;
  subjectKind: SubjectKind;
  subjectName: string;
  reason: MissReason;
  met: boolean;
};

export type Eligibility = {
  employeeId: string;
  eligible: boolean;
  requirements: EligibilityRow[];
};

export function buildRequirementPayload(form: { queueId: string; subjectKind: SubjectKind | ""; subjectId: string }) {
  if (!form.queueId) return { ok: false as const, message: "Choose a queue." };
  if (!form.subjectKind) return { ok: false as const, message: "Choose whether it is a certificate or a course." };
  if (!form.subjectId) return { ok: false as const, message: "Choose what is required." };
  return {
    ok: true as const,
    payload: { queueId: form.queueId, subjectKind: form.subjectKind, subjectId: form.subjectId },
  };
}

/** Requirements grouped by queue, in the order they arrive. */
export function groupByQueue(rows: readonly EligibilityRow[]) {
  const groups = new Map<string, { queueName: string; rows: EligibilityRow[] }>();
  for (const r of rows) {
    const g = groups.get(r.queueId) ?? { queueName: r.queueName, rows: [] };
    g.rows.push(r);
    groups.set(r.queueId, g);
  }
  return [...groups.entries()].map(([queueId, g]) => ({ queueId, ...g, ready: g.rows.every((r) => r.met) }));
}
