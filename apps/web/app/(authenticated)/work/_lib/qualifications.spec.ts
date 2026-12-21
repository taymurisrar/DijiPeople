import { buildRequirementPayload, groupByQueue, type EligibilityRow } from "./qualifications";

const row = (queueId: string, met: boolean): EligibilityRow => ({
  requirementId: `${queueId}-${met}`,
  queueId,
  queueName: queueId.toUpperCase(),
  subjectKind: "TRAINING_COURSE",
  subjectName: "x",
  reason: "MISSING",
  met,
});

describe("qualifications helpers", () => {
  it("refuses an incomplete requirement with the reason", () => {
    expect(buildRequirementPayload({ queueId: "", subjectKind: "", subjectId: "" })).toEqual({ ok: false, message: "Choose a queue." });
    expect(buildRequirementPayload({ queueId: "q", subjectKind: "", subjectId: "" })).toMatchObject({ ok: false });
    expect(buildRequirementPayload({ queueId: "q", subjectKind: "TRAINING_COURSE", subjectId: "" })).toEqual({
      ok: false,
      message: "Choose what is required.",
    });
    expect(buildRequirementPayload({ queueId: "q", subjectKind: "TRAINING_COURSE", subjectId: "c" })).toEqual({
      ok: true,
      payload: { queueId: "q", subjectKind: "TRAINING_COURSE", subjectId: "c" },
    });
  });

  it("groups by queue and a queue is ready only when every requirement is met", () => {
    const groups = groupByQueue([row("a", true), row("b", true), row("a", false), row("b", true)]);
    expect(groups.map((g) => [g.queueId, g.rows.length, g.ready])).toEqual([
      ["a", 2, false],
      ["b", 2, true],
    ]);
  });
});
