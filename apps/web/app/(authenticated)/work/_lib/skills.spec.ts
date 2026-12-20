import {
  buildRequirementPayload,
  describeCell,
  matrixQuery,
  type MatrixCell,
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

describe("buildRequirementPayload", () => {
  const form = {
    skillId: "d1",
    targetType: "EMPLOYEE_LEVEL",
    targetId: "l1",
    minRank: "3",
    isMandatory: true,
    graceDays: "",
  };
  it("defaults an empty grace period to zero", () => {
    expect(buildRequirementPayload(form)).toEqual({
      ok: true,
      payload: {
        skillId: "d1",
        targetType: "EMPLOYEE_LEVEL",
        targetId: "l1",
        minRank: 3,
        isMandatory: true,
        graceDays: 0,
      },
    });
  });
  it.each([
    [{ skillId: "" }, "Choose a skill."],
    [{ targetType: "" }, "Choose what the requirement applies to."],
    [{ targetId: "" }, "Choose the level, job title or work profile."],
    [{ minRank: "" }, "Choose the minimum level."],
    [{ graceDays: "400" }, "The grace period is 0 to 365 days."],
    [{ graceDays: "1.5" }, "The grace period is 0 to 365 days."],
  ])("refuses %j", (change, message) => {
    expect(buildRequirementPayload({ ...form, ...change })).toEqual({ ok: false, message });
  });
});

describe("describeCell and matrixQuery", () => {
  const cell: MatrixCell = {
    requirementId: "r1",
    skillId: "d1",
    skillName: "Python",
    isMandatory: true,
    minRank: 3,
    minLabel: "Competent",
    heldRank: 2,
    heldLabel: "Basic",
    verified: true,
    status: "BELOW",
    gap: 1,
    graceEndsOn: "2026-01-01",
  };
  it("never reads a missing record as a zero level", () => {
    expect(describeCell(cell)).toBe("Below: Basic, 1 short (needs Competent)");
    expect(describeCell({ ...cell, status: "MISSING", heldRank: null, heldLabel: "", gap: null })).toBe(
      "Missing: no record (needs Competent)",
    );
    expect(describeCell({ ...cell, status: "UNAVAILABLE", heldRank: null, heldLabel: "", gap: null })).toBe(
      "Unavailable: no record yet (needs Competent)",
    );
    expect(describeCell({ ...cell, status: "MET", gap: 0 })).toBe("Met: Basic (needs Competent)");
  });
  it("leaves empty filters out of the query", () => {
    expect(
      matrixQuery({ employeeLevelId: "", designationId: "t1", teamId: "", page: 2, pageSize: 25 }),
    ).toBe("?designationId=t1&page=2&pageSize=25");
  });
});
