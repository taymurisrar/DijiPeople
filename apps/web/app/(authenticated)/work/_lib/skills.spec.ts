import {
  buildCreateSkillPayload,
  buildUpdateSkillPayload,
  type EmployeeSkill,
} from "./skills";

const skill: EmployeeSkill = {
  id: "s1",
  employeeId: "e1",
  employeeName: "Pia",
  skill: "react",
  displayName: "React",
  proficiency: "ADVANCED",
  verificationStatus: "VERIFIED",
  verifiedAt: null,
  verifiedById: null,
  effectiveFrom: "2026-01-01",
  effectiveTo: null,
};

describe("buildCreateSkillPayload", () => {
  const form = {
    employeeId: "e1",
    skill: "  React ",
    proficiency: "EXPERT" as const,
    effectiveFrom: "2026-01-01",
    effectiveTo: "",
  };

  it("trims the name and leaves an open end out", () => {
    expect(buildCreateSkillPayload(form)).toEqual({
      ok: true,
      payload: {
        employeeId: "e1",
        skill: "React",
        proficiency: "EXPERT",
        effectiveFrom: "2026-01-01",
      },
    });
  });

  it.each([
    [{ employeeId: "" }, "Choose a person."],
    [{ skill: "   " }, "Name the skill."],
    [{ skill: "x".repeat(61) }, "The skill name is too long."],
    [{ effectiveFrom: "" }, "Choose the date the skill takes effect."],
    [{ effectiveTo: "2025-12-31" }, "The end date is before the start date."],
  ])("refuses %j", (change, message) => {
    expect(buildCreateSkillPayload({ ...form, ...change })).toEqual({ ok: false, message });
  });
});

describe("buildUpdateSkillPayload", () => {
  it("sends the proficiency only when it changed", () => {
    expect(
      buildUpdateSkillPayload({ original: skill, proficiency: "EXPERT", effectiveTo: "" }),
    ).toEqual({ ok: true, payload: { proficiency: "EXPERT" } });
  });

  it("says when nothing changed, and refuses an end before the start", () => {
    expect(
      buildUpdateSkillPayload({ original: skill, proficiency: "ADVANCED", effectiveTo: "" }),
    ).toEqual({ ok: false, message: "Nothing has changed." });
    expect(
      buildUpdateSkillPayload({
        original: skill,
        proficiency: "ADVANCED",
        effectiveTo: "2025-01-01",
      }),
    ).toEqual({ ok: false, message: "The end date is before the start date." });
  });
});
