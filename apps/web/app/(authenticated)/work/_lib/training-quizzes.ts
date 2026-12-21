import type { Built } from "./labor-cost";

/*
 * WP-12.S5. Quizzes on the client. The server grades and decides who may author or attempt;
 * this holds the shapes and the validation that produces the authoring body. The taker never
 * receives the correct flags.
 */

export type AuthorOption = { id?: string; text: string; isCorrect: boolean };
export type AuthorQuestion = { id?: string; prompt: string; points: number; options: AuthorOption[] };
export type AuthorQuiz = {
  id: string;
  courseId: string;
  title: string;
  passPercent: number;
  maxAttempts: number | null;
  isArchived: boolean;
  attemptCount: number;
  questions: AuthorQuestion[];
};

export type TakerQuestion = {
  id: string;
  prompt: string;
  points: number;
  allowMultiple: boolean;
  options: Array<{ id: string; text: string }>;
};
export type TakerQuiz = {
  id: string;
  title: string;
  passPercent: number;
  maxAttempts: number | null;
  attemptsUsed: number;
  passed: boolean;
  bestPercent: number;
  questions: TakerQuestion[];
};

export type AttemptResult = {
  id: string;
  attemptNo: number;
  score: number;
  maxScore: number;
  percent: number;
  passed: boolean;
  submittedAt: string;
  attemptsLeft?: number | null;
};

export type QuizForm = {
  title: string;
  passPercent: string;
  maxAttempts: string;
  questions: Array<{
    prompt: string;
    points: string;
    options: Array<{ text: string; isCorrect: boolean }>;
  }>;
};

export const emptyQuestion = () => ({
  prompt: "",
  points: "1",
  options: [
    { text: "", isCorrect: true },
    { text: "", isCorrect: false },
  ],
});

export function formFromQuiz(quiz: AuthorQuiz | null): QuizForm {
  if (!quiz) return { title: "", passPercent: "70", maxAttempts: "", questions: [emptyQuestion()] };
  return {
    title: quiz.title,
    passPercent: String(quiz.passPercent),
    maxAttempts: quiz.maxAttempts === null ? "" : String(quiz.maxAttempts),
    questions: quiz.questions.map((q) => ({
      prompt: q.prompt,
      points: String(q.points),
      options: q.options.map((o) => ({ text: o.text, isCorrect: o.isCorrect })),
    })),
  };
}

const whole = (v: string) => /^\d+$/.test(v.trim());

export function buildQuizPayload(form: QuizForm): Built<{
  title: string;
  passPercent: number;
  maxAttempts?: number;
  questions: Array<{ prompt: string; points: number; options: Array<{ text: string; isCorrect: boolean }> }>;
}> {
  const title = form.title.trim();
  if (title.length < 2) return { ok: false, message: "Enter a quiz title." };
  if (!whole(form.passPercent) || Number(form.passPercent) < 1 || Number(form.passPercent) > 100) {
    return { ok: false, message: "The pass mark is a whole percentage from 1 to 100." };
  }
  if (form.maxAttempts.trim() && (!whole(form.maxAttempts) || Number(form.maxAttempts) < 1 || Number(form.maxAttempts) > 20)) {
    return { ok: false, message: "Attempts are a whole number from 1 to 20, or empty for no limit." };
  }
  if (form.questions.length === 0) return { ok: false, message: "Add at least one question." };
  const questions = [];
  for (const [i, q] of form.questions.entries()) {
    const n = i + 1;
    if (q.prompt.trim().length < 2) return { ok: false, message: `Enter the text of question ${n}.` };
    if (!whole(q.points) || Number(q.points) < 1 || Number(q.points) > 100) {
      return { ok: false, message: `Points for question ${n} are a whole number from 1 to 100.` };
    }
    const options = q.options.map((o) => ({ text: o.text.trim(), isCorrect: o.isCorrect }));
    if (options.length < 2 || options.some((o) => !o.text)) {
      return { ok: false, message: `Question ${n} needs at least two options, each with text.` };
    }
    const correct = options.filter((o) => o.isCorrect).length;
    if (correct < 1 || correct === options.length) {
      return { ok: false, message: `Question ${n} needs at least one correct and one incorrect option.` };
    }
    questions.push({ prompt: q.prompt.trim(), points: Number(q.points), options });
  }
  return {
    ok: true,
    payload: {
      title,
      passPercent: Number(form.passPercent),
      ...(form.maxAttempts.trim() ? { maxAttempts: Number(form.maxAttempts) } : {}),
      questions,
    },
  };
}

/** The answers body for an attempt: every question, chosen option ids. */
export function buildAnswers(quiz: TakerQuiz, chosen: Record<string, string[]>) {
  return { answers: quiz.questions.map((q) => ({ questionId: q.id, optionIds: chosen[q.id] ?? [] })) };
}

export const attemptSummary = (a: AttemptResult) =>
  `Attempt ${a.attemptNo}: ${a.score} of ${a.maxScore} points (${a.percent}%) - ${a.passed ? "passed" : "not passed"}`;
