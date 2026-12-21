/*
 * WP-12.S5. Grading is arithmetic the server owns: a question earns its points only when the
 * chosen options are exactly the correct options (no partial credit, so a "select all" question
 * cannot be passed by ticking everything). The pass test is an integer comparison so a fraction
 * never rounds a failing score into a pass.
 */
export type GradableQuestion = {
  id: string;
  points: number;
  options: Array<{ id: string; isCorrect: boolean }>;
};

export type GradedQuestion = {
  questionId: string;
  optionIds: string[];
  correct: boolean;
  awarded: number;
};

export function gradeAttempt(
  questions: readonly GradableQuestion[],
  answers: ReadonlyArray<{ questionId: string; optionIds: string[] }>,
): { graded: GradedQuestion[]; score: number; maxScore: number } {
  const byQuestion = new Map(answers.map((a) => [a.questionId, a.optionIds]));
  let score = 0;
  let maxScore = 0;
  const graded = questions.map((q) => {
    maxScore += q.points;
    const chosen = new Set(byQuestion.get(q.id) ?? []);
    const correctIds = q.options.filter((o) => o.isCorrect).map((o) => o.id);
    const correct =
      chosen.size === correctIds.length &&
      correctIds.every((id) => chosen.has(id));
    const awarded = correct ? q.points : 0;
    score += awarded;
    return {
      questionId: q.id,
      optionIds: [...chosen],
      correct,
      awarded,
    };
  });
  return { graded, score, maxScore };
}

export const percentOf = (score: number, maxScore: number) =>
  maxScore <= 0 ? 0 : Math.floor((score * 100) / maxScore);

/** score/max >= pass/100, compared without division. */
export const isPassing = (
  score: number,
  maxScore: number,
  passPercent: number,
) => maxScore > 0 && score * 100 >= passPercent * maxScore;
