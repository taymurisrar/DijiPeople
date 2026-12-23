import { buildAnswers, buildSurveyPayload, draftFromSurvey, EMPTY_DRAFT, type ManagedSurvey, type QuestionView } from "./surveys-lib";

const good = { ...EMPTY_DRAFT, title: "Engagement", anonymity: "ANONYMOUS" as const, questions: [{ prompt: "How are you?", type: "SCALE" as const, required: true, options: "" }] };

describe("buildSurveyPayload", () => {
  it("builds an everyone survey", () => {
    expect(buildSurveyPayload(good)).toEqual({
      ok: true,
      payload: {
        title: "Engagement",
        description: undefined,
        kind: "SURVEY",
        anonymity: "ANONYMOUS",
        collectDepartment: false,
        audiences: [{ type: "ALL" }],
        questions: [{ prompt: "How are you?", type: "SCALE", required: true }],
      },
    });
  });

  it("makes the author choose between anonymous and confidential", () => {
    expect(buildSurveyPayload({ ...good, anonymity: "" })).toMatchObject({ ok: false, message: "Choose whether answers are anonymous or confidential." });
  });

  it("names the question that is wrong", () => {
    expect(buildSurveyPayload({ ...good, questions: [{ ...good.questions[0], prompt: " " }] })).toMatchObject({ ok: false, message: "Question 1: write the question." });
    expect(buildSurveyPayload({ ...good, questions: [{ prompt: "Pick", type: "CHOICE", required: false, options: "only one" }] })).toMatchObject({
      ok: false,
      message: "Question 1: list at least two options.",
    });
  });

  it("limits a pulse check to five questions and needs an audience", () => {
    const many = Array.from({ length: 6 }, () => good.questions[0]);
    expect(buildSurveyPayload({ ...good, kind: "PULSE", questions: many })).toMatchObject({ ok: false });
    expect(buildSurveyPayload({ ...good, everyone: false })).toMatchObject({ ok: false, message: "Choose who is invited." });
  });

  it("sends choice options one per line", () => {
    const built = buildSurveyPayload({ ...good, questions: [{ prompt: "Pick", type: "CHOICE", required: false, options: "A\n\n B " }] });
    expect(built).toMatchObject({ ok: true, payload: { questions: [{ options: ["A", "B"] }] } });
  });
});

describe("buildAnswers", () => {
  const questions: QuestionView[] = [
    { id: "q1", position: 1, prompt: "Rate", type: "SCALE", required: true, options: null },
    { id: "q2", position: 2, prompt: "Say", type: "TEXT", required: false, options: null },
  ];
  it("sends numbers for a scale and leaves empty optional answers out", () => {
    expect(buildAnswers(questions, { q1: "4", q2: " " })).toEqual({ ok: true, answers: [{ questionId: "q1", value: 4 }] });
  });
  it("names a missing required answer", () => {
    expect(buildAnswers(questions, { q2: "hi" })).toEqual({ ok: false, message: "Question 1 needs an answer." });
  });
});

describe("draftFromSurvey", () => {
  it("restores the questions and the audience for editing", () => {
    const survey = {
      id: "s1",
      title: "T",
      description: null,
      kind: "PULSE",
      status: "DRAFT",
      anonymity: "CONFIDENTIAL",
      collectDepartment: true,
      threshold: 5,
      statement: "",
      invited: 0,
      participated: 0,
      belowThreshold: false,
      audiences: [{ type: "TEAM", targetId: "t1", label: "Ops" }],
      questions: [{ id: "q", position: 1, prompt: "P", type: "CHOICE", required: true, options: ["A", "B"] }],
    } as ManagedSurvey;
    expect(draftFromSurvey(survey)).toMatchObject({ anonymity: "CONFIDENTIAL", everyone: false, teamIds: ["t1"], questions: [{ prompt: "P", options: "A\nB" }] });
  });
});
