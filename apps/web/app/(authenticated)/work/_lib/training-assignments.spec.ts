import {
  buildAssignPayload,
  buildRulePayload,
  buildSubmitPayload,
  isCalendarDay,
  isOpenAssignment,
} from "./training-assignments";

describe("training assignment forms", () => {
  it("accepts only real calendar days", () => {
    expect(isCalendarDay("2026-12-14")).toBe(true);
    expect(isCalendarDay("2026-02-30")).toBe(false);
    expect(isCalendarDay("2028-02-29")).toBe(true);
    expect(isCalendarDay("12/14/2026")).toBe(false);
    expect(isCalendarDay("2026-13-01")).toBe(false);
  });

  it("builds an assign payload and refuses an empty selection", () => {
    const base = { courseId: "c", employeeIds: ["e"], dueOn: "", isMandatory: true, countsAsWorkTime: false };
    expect(buildAssignPayload(base)).toEqual({
      ok: true,
      payload: { courseId: "c", employeeIds: ["e"], isMandatory: true, countsAsWorkTime: false },
    });
    expect(buildAssignPayload({ ...base, employeeIds: [] }).ok).toBe(false);
    expect(buildAssignPayload({ ...base, courseId: "" }).ok).toBe(false);
    expect(buildAssignPayload({ ...base, dueOn: "tomorrow" }).ok).toBe(false);
  });

  it("requires evidence unless every item is done, and minutes for work-time training", () => {
    expect(buildSubmitPayload({ evidenceNote: "", claimedMinutes: "" }, false, false).ok).toBe(false);
    expect(buildSubmitPayload({ evidenceNote: "", claimedMinutes: "" }, false, true)).toEqual({
      ok: true,
      payload: {},
    });
    expect(buildSubmitPayload({ evidenceNote: "x", claimedMinutes: "" }, true, true).ok).toBe(false);
    expect(buildSubmitPayload({ evidenceNote: "x", claimedMinutes: "90" }, true, true)).toEqual({
      ok: true,
      payload: { evidenceNote: "x", claimedMinutes: 90 },
    });
    expect(buildSubmitPayload({ evidenceNote: "x", claimedMinutes: "1441" }, true, true).ok).toBe(false);
  });

  it("a rule needs an audience and a sane number of days", () => {
    const base = {
      courseId: "c",
      name: "New joiners",
      roleKeys: ["employee"],
      levelIds: [],
      onlyJoinersFrom: "",
      dueInDays: "30",
      isMandatory: true,
      countsAsWorkTime: false,
    };
    expect(buildRulePayload(base).ok).toBe(true);
    expect(buildRulePayload({ ...base, roleKeys: [] }).ok).toBe(false);
    expect(buildRulePayload({ ...base, dueInDays: "366" }).ok).toBe(false);
    expect(buildRulePayload({ ...base, name: "x" }).ok).toBe(false);
  });

  it("treats assigned and in progress as open", () => {
    expect(isOpenAssignment({ status: "ASSIGNED" })).toBe(true);
    expect(isOpenAssignment({ status: "SUBMITTED" })).toBe(false);
  });
});
