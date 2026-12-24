/*
 * WP-13.S8. Surveys on the client. The API decides who is invited, whether identity is kept and when a
 * number may be shown; this holds the shapes, labels and the payload checks that give a person a reason
 * before the request is sent. The identity notice the API sends with a survey is shown as it arrives.
 */
export type SurveyStatus = "DRAFT" | "OPEN" | "CLOSED";
export type SurveyKind = "SURVEY" | "PULSE";
export type Anonymity = "ANONYMOUS" | "CONFIDENTIAL";
export type QuestionType = "SCALE" | "CHOICE" | "TEXT";

export const STATUS_LABELS: Record<SurveyStatus, string> = { DRAFT: "Draft", OPEN: "Open", CLOSED: "Closed" };
export const KIND_LABELS: Record<SurveyKind, string> = { SURVEY: "Survey", PULSE: "Pulse check" };
export const ANONYMITY_LABELS: Record<Anonymity, string> = { ANONYMOUS: "Anonymous", CONFIDENTIAL: "Confidential, not anonymous" };
export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = { SCALE: "Scale 1 to 5", CHOICE: "Choice", TEXT: "Free text" };

export type AudienceRow = { type: "ALL" | "DEPARTMENT" | "TEAM" | "ROLE"; targetId: string | null; label: string };

export type QuestionView = {
  id: string;
  position: number;
  prompt: string;
  type: QuestionType;
  required: boolean;
  options: string[] | null;
};

export type ManagedSurvey = {
  id: string;
  title: string;
  description: string | null;
  kind: SurveyKind;
  status: SurveyStatus;
  anonymity: Anonymity;
  collectDepartment: boolean;
  threshold: number;
  statement: string;
  invited: number;
  participated: number | null;
  belowThreshold: boolean;
  audiences: AudienceRow[];
  questionCount?: number;
  questions?: QuestionView[];
};

export type MySurvey = {
  id: string;
  title: string;
  description: string | null;
  kind: SurveyKind;
  anonymity: Anonymity;
  questionCount: number;
  responded: boolean;
};

export type SurveyForm = {
  id: string;
  title: string;
  description: string | null;
  kind: SurveyKind;
  anonymity: Anonymity;
  collectDepartment: boolean;
  statement: string;
  responded: boolean;
  myAnswers: Record<string, number | string> | null;
  questions: QuestionView[];
};

export type AudienceOptions = {
  departments: Array<{ id: string; name: string }>;
  teams: Array<{ id: string; name: string }>;
  roles: Array<{ id: string; name: string }>;
};

type Stats =
  | { n: number; mean: number; distribution: Record<string, number> }
  | { n: number; counts: Array<{ option: string; count: number }> };

export type QuestionResult = {
  id: string;
  position: number;
  prompt: string;
  type: QuestionType;
  suppressed: boolean;
  n: number | null;
  stats?: Stats;
  texts?: string[];
  groups?: Array<{ department: string; stats: Stats }>;
  otherGroups?: Stats;
  groupsSuppressed?: boolean;
};

export type Results = {
  id: string;
  title: string;
  threshold: number;
  statement: string;
  released: boolean;
  respondents: number | null;
  questions: QuestionResult[];
};

export type QuestionDraft = { prompt: string; type: QuestionType; required: boolean; options: string };

export const EMPTY_QUESTION: QuestionDraft = { prompt: "", type: "SCALE", required: false, options: "" };

export type SurveyDraft = {
  title: string;
  description: string;
  kind: SurveyKind;
  anonymity: Anonymity | "";
  collectDepartment: boolean;
  everyone: boolean;
  departmentIds: string[];
  teamIds: string[];
  roleIds: string[];
  questions: QuestionDraft[];
};

export const EMPTY_DRAFT: SurveyDraft = {
  title: "",
  description: "",
  kind: "SURVEY",
  anonymity: "",
  collectDepartment: false,
  everyone: true,
  departmentIds: [],
  teamIds: [],
  roleIds: [],
  questions: [EMPTY_QUESTION],
};

export function draftFromSurvey(s: ManagedSurvey): SurveyDraft {
  const ids = (type: AudienceRow["type"]) => s.audiences.filter((r) => r.type === type && r.targetId).map((r) => r.targetId as string);
  return {
    title: s.title,
    description: s.description ?? "",
    kind: s.kind,
    anonymity: s.anonymity,
    collectDepartment: s.collectDepartment,
    everyone: s.audiences.some((r) => r.type === "ALL"),
    departmentIds: ids("DEPARTMENT"),
    teamIds: ids("TEAM"),
    roleIds: ids("ROLE"),
    questions: (s.questions ?? []).map((q) => ({
      prompt: q.prompt,
      type: q.type,
      required: q.required,
      options: (q.options ?? []).join("\n"),
    })),
  };
}

export type PayloadResult = { ok: true; payload: Record<string, unknown> } | { ok: false; message: string };

export function buildSurveyPayload(draft: SurveyDraft): PayloadResult {
  if (draft.title.trim().length < 2) return { ok: false, message: "Give the survey a title." };
  if (!draft.anonymity) return { ok: false, message: "Choose whether answers are anonymous or confidential." };
  if (draft.questions.length === 0) return { ok: false, message: "Add at least one question." };
  if (draft.kind === "PULSE" && draft.questions.length > 5) return { ok: false, message: "A pulse check has at most 5 questions." };
  const questions: Array<Record<string, unknown>> = [];
  for (const [i, q] of draft.questions.entries()) {
    if (!q.prompt.trim()) return { ok: false, message: `Question ${i + 1}: write the question.` };
    const options = q.options.split("\n").map((o) => o.trim()).filter(Boolean);
    if (q.type === "CHOICE" && options.length < 2) return { ok: false, message: `Question ${i + 1}: list at least two options.` };
    questions.push({ prompt: q.prompt.trim(), type: q.type, required: q.required, ...(q.type === "CHOICE" ? { options } : {}) });
  }
  const audiences: Array<{ type: string; targetId?: string }> = draft.everyone
    ? [{ type: "ALL" }]
    : [
        ...draft.departmentIds.map((id) => ({ type: "DEPARTMENT", targetId: id })),
        ...draft.teamIds.map((id) => ({ type: "TEAM", targetId: id })),
        ...draft.roleIds.map((id) => ({ type: "ROLE", targetId: id })),
      ];
  if (audiences.length === 0) return { ok: false, message: "Choose who is invited." };
  return {
    ok: true,
    payload: {
      title: draft.title.trim(),
      description: draft.description.trim() || undefined,
      kind: draft.kind,
      anonymity: draft.anonymity,
      collectDepartment: draft.collectDepartment,
      audiences,
      questions,
    },
  };
}

export type AnswerDraft = Record<string, string>;

/** Turn what was typed into the answers the API takes; empty ones are left out and required ones are named. */
export function buildAnswers(
  questions: QuestionView[],
  drafts: AnswerDraft,
): { ok: true; answers: Array<{ questionId: string; value: number | string }> } | { ok: false; message: string } {
  const answers: Array<{ questionId: string; value: number | string }> = [];
  for (const q of questions) {
    const raw = (drafts[q.id] ?? "").trim();
    if (!raw) {
      if (q.required) return { ok: false, message: `Question ${q.position} needs an answer.` };
      continue;
    }
    answers.push({ questionId: q.id, value: q.type === "SCALE" ? Number(raw) : raw });
  }
  if (answers.length === 0) return { ok: false, message: "Answer at least one question." };
  return { ok: true, answers };
}
