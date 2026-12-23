import { randomInt } from 'node:crypto';

/*
 * DP-MASTER WP-13.S8. The rules that make a survey honest about who can learn what, kept as pure
 * functions so every release of a number goes through one place.
 *
 * What is promised, exactly (and what is not):
 *  - ANONYMOUS: an answer set is stored with no user id and no timestamp. That a person has taken part is
 *    recorded in a separate table (one row per person per survey, day granularity, no reference to any
 *    answer), which is how "once per person" is enforced without a link. This protects against managers,
 *    HR and anyone reading results through the product. It does not protect against someone with direct
 *    database access who watches the system at the instant a person submits, and where a survey breaks
 *    results down by department the department is stored beside the answers; the UI says both.
 *  - CONFIDENTIAL: answers are stored with the respondent's id so they can review their own. Nobody can
 *    fetch another person's answers; results are aggregate-only under the same thresholds.
 *  - In both modes: results exist only after the survey is closed (a number that changes as responses
 *    arrive can be differenced), a closed survey is never reopened, and every figure, free-text list and
 *    department cut covers at least the minimum number of respondents. When some cuts are hidden the
 *    rest are hidden until what is left over also covers the minimum, so a hidden cut cannot be read off
 *    as the total minus the cuts that are shown.
 */
export const DEFAULT_MIN_RESPONDENTS = 5;
export const MIN_RESPONDENTS_FLOOR = 3;
export const MIN_RESPONDENTS_CEILING = 50;
export const MAX_QUESTIONS = 30;
export const MAX_PULSE_QUESTIONS = 5;
export const SCALE_MIN = 1;
export const SCALE_MAX = 5;
export const MAX_TEXT_ANSWER = 2000;
export const MAX_OPTIONS = 10;
export const REMINDER_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const RESPONSE_CAP = 20000;

export type QuestionType = 'SCALE' | 'CHOICE' | 'TEXT';
export type Anonymity = 'ANONYMOUS' | 'CONFIDENTIAL';

export type QuestionDef = {
  id: string;
  position: number;
  prompt: string;
  type: QuestionType;
  required: boolean;
  options: string[] | null;
};

export type AnswerValue = number | string;
export type AnswerMap = Record<string, AnswerValue>;

export const statementFor = (anonymity: Anonymity, threshold: number) =>
  anonymity === 'ANONYMOUS'
    ? `Anonymous. Your answers are saved without your name or user id. The system only records that you have responded, in a separate place that cannot be matched to your answers, so you can answer once. Results appear only for groups of ${threshold} or more people. Free-text answers are shown as written without names, so leave out details that would identify you. This cannot protect against someone with direct access to the database watching at the moment you submit.`
    : `Confidential, not anonymous. Your answers are saved with your name so you can review them. Nobody can open anyone's individual answers: managers and HR see only combined results, for groups of ${threshold} or more people.`;

export const effectiveThreshold = (snapshot: number, tenantSetting: number) =>
  Math.max(snapshot, tenantSetting, MIN_RESPONDENTS_FLOOR);

export function canRemind(lastRemindedAt: Date | null, now: Date): boolean {
  return (
    !lastRemindedAt ||
    now.getTime() - lastRemindedAt.getTime() >= REMINDER_INTERVAL_MS
  );
}

/* ------------------------------ questions ------------------------------ */

export type QuestionInput = {
  prompt: string;
  type: QuestionType;
  required?: boolean;
  options?: string[] | null;
};

/** The reason a question list is not acceptable, or null. */
export function questionsProblem(
  questions: ReadonlyArray<QuestionInput>,
  kind: 'SURVEY' | 'PULSE',
): string | null {
  if (questions.length === 0) return 'Add at least one question.';
  const max = kind === 'PULSE' ? MAX_PULSE_QUESTIONS : MAX_QUESTIONS;
  if (questions.length > max) {
    return kind === 'PULSE'
      ? `A pulse check has at most ${MAX_PULSE_QUESTIONS} questions.`
      : `A survey has at most ${MAX_QUESTIONS} questions.`;
  }
  for (const [i, q] of questions.entries()) {
    const label = `Question ${i + 1}`;
    if (!q.prompt.trim()) return `${label}: write the question.`;
    if (q.type === 'CHOICE') {
      const options = (q.options ?? []).map((o) => o.trim());
      if (options.length < 2) return `${label}: list at least two options.`;
      if (options.length > MAX_OPTIONS)
        return `${label}: at most ${MAX_OPTIONS} options.`;
      if (options.some((o) => !o))
        return `${label}: an option cannot be empty.`;
      const lower = options.map((o) => o.toLowerCase());
      if (new Set(lower).size !== lower.length)
        return `${label}: options must differ.`;
    } else if (q.options?.length) {
      return `${label}: only a choice question has options.`;
    }
  }
  return null;
}

/* ------------------------------- answers -------------------------------- */

export type AnswersCheck =
  | { ok: true; answers: AnswerMap }
  | { ok: false; message: string };

/** Validate and normalise a submission against the survey's own questions. Unknown questions are refused. */
export function checkAnswers(
  questions: ReadonlyArray<QuestionDef>,
  given: ReadonlyArray<{ questionId: string; value?: unknown }>,
): AnswersCheck {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const out: AnswerMap = {};
  for (const a of given) {
    const q = byId.get(a.questionId);
    if (!q)
      return { ok: false, message: 'An answer names an unknown question.' };
    if (a.questionId in out)
      return { ok: false, message: 'A question is answered twice.' };
    if (a.value === null || a.value === undefined || a.value === '') continue;
    if (q.type === 'SCALE') {
      const n = a.value;
      if (
        typeof n !== 'number' ||
        !Number.isInteger(n) ||
        n < SCALE_MIN ||
        n > SCALE_MAX
      ) {
        return {
          ok: false,
          message: `Question ${q.position}: choose ${SCALE_MIN} to ${SCALE_MAX}.`,
        };
      }
      out[q.id] = n;
    } else if (q.type === 'CHOICE') {
      if (typeof a.value !== 'string' || !(q.options ?? []).includes(a.value)) {
        return {
          ok: false,
          message: `Question ${q.position}: choose one of the options.`,
        };
      }
      out[q.id] = a.value;
    } else {
      if (typeof a.value !== 'string') {
        return { ok: false, message: `Question ${q.position}: write text.` };
      }
      const text = a.value
        .replace(/\r\n?/g, '\n')
        // eslint-disable-next-line no-control-regex -- stripping control characters is the point.
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        .trim();
      if (text.length > MAX_TEXT_ANSWER) {
        return {
          ok: false,
          message: `Question ${q.position}: at most ${MAX_TEXT_ANSWER} characters.`,
        };
      }
      if (text) out[q.id] = text;
    }
  }
  for (const q of questions) {
    if (q.required && !(q.id in out)) {
      return { ok: false, message: `Question ${q.position} needs an answer.` };
    }
  }
  if (Object.keys(out).length === 0) {
    return { ok: false, message: 'Answer at least one question.' };
  }
  return { ok: true, answers: out };
}

/* ------------------------------ suppression ----------------------------- */

export type Cut = { key: string; n: number };

/**
 * Which cuts of one partition may be shown. A cut with fewer than `threshold` respondents is hidden.
 * Hidden cuts together form a remainder that anyone can compute as "total minus the shown cuts"; when
 * that remainder is non-empty but smaller than the threshold it is itself a small group, so the
 * smallest shown cut is hidden too, until the remainder reaches the threshold or nothing is shown.
 */
export function partitionVisible(
  cuts: ReadonlyArray<Cut>,
  threshold: number,
): { shown: string[]; hidden: string[]; hiddenN: number } {
  const sorted = [...cuts].filter((c) => c.n > 0).sort((a, b) => a.n - b.n);
  const hidden = sorted.filter((c) => c.n < threshold);
  const shown = sorted.filter((c) => c.n >= threshold);
  let hiddenN = hidden.reduce((sum, c) => sum + c.n, 0);
  while (hiddenN > 0 && hiddenN < threshold && shown.length > 0) {
    const smallest = shown.shift() as Cut;
    hidden.push(smallest);
    hiddenN += smallest.n;
  }
  if (hiddenN > 0 && hiddenN < threshold) {
    // Nothing left to fold in: the whole partition is too small to split.
    return { shown: [], hidden: sorted.map((c) => c.key), hiddenN: 0 };
  }
  return {
    shown: shown.map((c) => c.key),
    hidden: hidden.map((c) => c.key),
    hiddenN,
  };
}

/* -------------------------------- results ------------------------------- */

export type ResponseRow = { departmentId: string | null; answers: AnswerMap };

type ScaleStats = {
  n: number;
  mean: number;
  distribution: Record<string, number>;
};
type ChoiceStats = {
  n: number;
  counts: Array<{ option: string; count: number }>;
};
type Stats = ScaleStats | ChoiceStats;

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

const NO_DEPARTMENT = '__none__';

function statsOf(question: QuestionDef, values: AnswerValue[]): Stats {
  if (question.type === 'SCALE') {
    const nums = values as number[];
    const distribution: Record<string, number> = {};
    for (let v = SCALE_MIN; v <= SCALE_MAX; v++) distribution[String(v)] = 0;
    for (const v of nums) distribution[String(v)] += 1;
    const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
    return {
      n: nums.length,
      mean: Math.round(mean * 10) / 10,
      distribution,
    };
  }
  return {
    n: values.length,
    counts: (question.options ?? []).map((option) => ({
      option,
      count: values.filter((v) => v === option).length,
    })),
  };
}

/** A uniformly random order, so a free-text list carries no information about who answered first. */
export function shuffled<T>(items: ReadonlyArray<T>): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export type ResultsInput = {
  questions: ReadonlyArray<QuestionDef>;
  responses: ReadonlyArray<ResponseRow>;
  threshold: number;
  collectDepartment: boolean;
  departmentNames: ReadonlyMap<string, string>;
};

export function buildResults(input: ResultsInput): QuestionResult[] {
  const { questions, responses, threshold } = input;
  return [...questions]
    .sort((a, b) => a.position - b.position)
    .map((q): QuestionResult => {
      const answered = responses
        .filter((r) => q.id in r.answers)
        .map((r) => ({ department: r.departmentId, value: r.answers[q.id] }));
      const base = {
        id: q.id,
        position: q.position,
        prompt: q.prompt,
        type: q.type,
      };
      if (answered.length < threshold) {
        return { ...base, suppressed: true, n: null };
      }
      if (q.type === 'TEXT') {
        return {
          ...base,
          suppressed: false,
          n: answered.length,
          texts: shuffled(answered.map((a) => String(a.value))),
        };
      }
      const result: QuestionResult = {
        ...base,
        suppressed: false,
        n: answered.length,
        stats: statsOf(
          q,
          answered.map((a) => a.value),
        ),
      };
      if (input.collectDepartment) {
        const byDept = new Map<string, AnswerValue[]>();
        for (const a of answered) {
          const key = a.department ?? NO_DEPARTMENT;
          byDept.set(key, [...(byDept.get(key) ?? []), a.value]);
        }
        const visible = partitionVisible(
          [...byDept.entries()].map(([key, v]) => ({ key, n: v.length })),
          threshold,
        );
        result.groups = visible.shown.map((key) => ({
          department:
            key === NO_DEPARTMENT
              ? 'No department'
              : (input.departmentNames.get(key) ?? 'Removed department'),
          stats: statsOf(q, byDept.get(key) ?? []),
        }));
        if (visible.hiddenN >= threshold) {
          result.otherGroups = statsOf(
            q,
            visible.hidden.flatMap((key) => byDept.get(key) ?? []),
          );
        }
        result.groupsSuppressed = visible.hidden.length > 0;
      }
      return result;
    });
}
