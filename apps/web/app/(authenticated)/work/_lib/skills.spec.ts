import {
  buildCreateSkillPayload,
  buildDefinitionPayload,
  buildScalePayload,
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
  proficiencyRank: 4,
  proficiencyLabel: "Advanced",
  skillId: "d1",
  verificationStatus: "VERIFIED",
  verifiedAt: null,
  verifiedById: null,
  effectiveFrom: "2026-01-01",
  effectiveTo: null,
};

describe("buildCreateSkillPayload", () => {
  const form = {
    employeeId: "e1",
    skillId: "d1",
    proficiencyRank: "5",
    effectiveFrom: "2026-01-01",
    effectiveTo: "",
  };

  it("sends the definition and the rank, and leaves an open end out", () => {
    expect(buildCreateSkillPayload(form)).toEqual({
      ok: true,
      payload: {
        employeeId: "e1",
        skillId: "d1",
        proficiencyRank: 5,
        effectiveFrom: "2026-01-01",
      },
    });
  });

  it.each([
    [{ employeeId: "" }, "Choose a person."],
    [{ skillId: "" }, "Choose a skill."],
    [{ proficiencyRank: "" }, "Choose a level."],
    [{ effectiveFrom: "" }, "Choose the date the skill takes effect."],
    [{ effectiveTo: "2025-12-31" }, "The end date is before the start date."],
  ])("refuses %j", (change, message) => {
    expect(buildCreateSkillPayload({ ...form, ...change })).toEqual({ ok: false, message });
  });
});

describe("buildUpdateSkillPayload", () => {
  it("sends the rank only when it changed", () => {
    expect(
      buildUpdateSkillPayload({ original: skill, proficiencyRank: 5, effectiveTo: "" }),
    ).toEqual({ ok: true, payload: { proficiencyRank: 5 } });
  });

  it("says when nothing changed, and refuses an end before the start", () => {
    expect(
      buildUpdateSkillPayload({ original: skill, proficiencyRank: 4, effectiveTo: "" }),
    ).toEqual({ ok: false, message: "Nothing has changed." });
    expect(
      buildUpdateSkillPayload({ original: skill, proficiencyRank: 4, effectiveTo: "2025-01-01" }),
    ).toEqual({ ok: false, message: "The end date is before the start date." });
  });
});

describe("buildDefinitionPayload", () => {
  it("trims and bounds the fields", () => {
    expect(buildDefinitionPayload({ name: " Python ", category: " Eng ", description: "" })).toEqual({
      ok: true,
      payload: { name: "Python", category: "Eng", description: "" },
    });
    expect(buildDefinitionPayload({ name: " ", category: "", description: "" }).ok).toBe(false);
    expect(
      buildDefinitionPayload({ name: "x".repeat(61), category: "", description: "" }),
    ).toEqual({ ok: false, message: "The skill name is too long." });
  });
});

describe("buildScalePayload", () => {
  const rows = [
    { label: "Low", mapsTo: "BEGINNER" as const },
    { label: "High", mapsTo: "EXPERT" as const },
  ];
  it("numbers levels by row order", () => {
    expect(buildScalePayload(rows)).toEqual({
      ok: true,
      payload: {
        levels: [
          { rank: 1, label: "Low", mapsTo: "BEGINNER" },
          { rank: 2, label: "High", mapsTo: "EXPERT" },
        ],
      },
    });
  });
  it("refuses a duplicate name, a backwards mapping and a one-level scale", () => {
    expect(buildScalePayload([rows[0], { label: "low", mapsTo: "EXPERT" }]).ok).toBe(false);
    expect(buildScalePayload([rows[1], rows[0]])).toEqual({
      ok: false,
      message: "A higher level cannot map to a lower proficiency.",
    });
    expect(buildScalePayload([rows[0]]).ok).toBe(false);
  });
});
