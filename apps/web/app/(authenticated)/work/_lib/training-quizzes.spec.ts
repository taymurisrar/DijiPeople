import {
  attemptSummary,
  buildAnswers,
  buildQuizPayload,
  emptyQuestion,
  formFromQuiz,
  type TakerQuiz,
} from "./training-quizzes";

const base = () => {
  const f = formFromQuiz(null);
  f.title = "Fire quiz";
  f.questions[0] = { prompt: "Exit?", points: "2", options: [{ text: "A", isCorrect: true }, { text: "B", isCorrect: false }] };
  return f;
};

describe("buildQuizPayload", () => {
  it("builds a valid body and omits an empty attempt limit", () => {
    const built = buildQuizPayload(base());
    expect(built).toEqual({
      ok: true,
      payload: { title: "Fire quiz", passPercent: 70, questions: [{ prompt: "Exit?", points: 2, options: [{ text: "A", isCorrect: true }, { text: "B", isCorrect: false }] }] },
    });
    const limited = base();
    limited.maxAttempts = "3";
    expect(buildQuizPayload(limited)).toMatchObject({ ok: true, payload: { maxAttempts: 3 } });
  });

  it("refuses each way a quiz cannot be graded, with the reason", () => {
    const refusal = (mutate: (f: ReturnType<typeof base>) => void) => {
      const f = base();
      mutate(f);
      const r = buildQuizPayload(f);
      return r.ok ? "ok" : r.message;
    };
    expect(refusal((f) => (f.title = " "))).toBe("Enter a quiz title.");
    expect(refusal((f) => (f.passPercent = "0"))).toMatch(/pass mark/);
    expect(refusal((f) => (f.passPercent = "101"))).toMatch(/pass mark/);
    expect(refusal((f) => (f.maxAttempts = "0"))).toMatch(/Attempts/);
    expect(refusal((f) => (f.questions = []))).toBe("Add at least one question.");
    expect(refusal((f) => (f.questions[0].prompt = ""))).toBe("Enter the text of question 1.");
    expect(refusal((f) => (f.questions[0].points = "x"))).toMatch(/Points for question 1/);
    expect(refusal((f) => (f.questions[0].options[1].text = ""))).toMatch(/at least two options/);
    expect(refusal((f) => f.questions[0].options.forEach((o) => (o.isCorrect = false)))).toMatch(/one correct and one incorrect/);
    expect(refusal((f) => f.questions[0].options.forEach((o) => (o.isCorrect = true)))).toMatch(/one correct and one incorrect/);
    expect(refusal((f) => f.questions.push(emptyQuestion()))).toBe("Enter the text of question 2.");
  });
});

describe("taker helpers", () => {
  const quiz = {
    questions: [
      { id: "q1", prompt: "", points: 1, allowMultiple: false, options: [] },
      { id: "q2", prompt: "", points: 1, allowMultiple: true, options: [] },
    ],
  } as unknown as TakerQuiz;
  it("answers every question, empty when nothing is chosen", () => {
    expect(buildAnswers(quiz, { q2: ["a", "b"] })).toEqual({
      answers: [{ questionId: "q1", optionIds: [] }, { questionId: "q2", optionIds: ["a", "b"] }],
    });
  });
  it("summarises an attempt", () => {
    expect(attemptSummary({ id: "x", attemptNo: 2, score: 7, maxScore: 10, percent: 70, passed: true, submittedAt: "" })).toBe(
      "Attempt 2: 7 of 10 points (70%) - passed",
    );
  });
});
