import {
  blankLevels,
  buildCompetencyPayload,
  buildLevels,
  buildProfilePayload,
  describeGap,
  type GapRow,
} from "./competencies";

const row = (over: Partial<GapRow>): GapRow => ({
  competencyId: "c1",
  competencyName: "Focus",
  source: "EMPLOYEE_LEVEL",
  requiredRank: 3,
  requiredLabel: "Level 3",
  requiredDescriptor: "",
  skillName: "Empathy",
  heldRank: null,
  heldLabel: null,
  verified: null,
  status: "NOT_EVIDENCED",
  gap: null,
  ...over,
});

describe("competency payloads", () => {
  it("numbers the levels from 1 and trims the words", () => {
    const built = buildLevels([
      { label: " One ", descriptor: " a " },
      { label: "Two", descriptor: "b" },
    ]);
    expect(built).toEqual({
      ok: true,
      levels: [
        { rank: 1, label: "One", descriptor: "a" },
        { rank: 2, label: "Two", descriptor: "b" },
      ],
    });
  });

  it("names the level that is missing words", () => {
    expect(buildLevels([{ label: "One", descriptor: "a" }, { label: "", descriptor: "b" }])).toEqual({
      ok: false,
      message: "Give level 2 a name.",
    });
    expect(buildLevels([{ label: "One", descriptor: "a" }, { label: "Two", descriptor: " " }])).toEqual({
      ok: false,
      message: "Describe level 2.",
    });
  });

  it("refuses too few levels and builds a payload only when complete", () => {
    expect(buildLevels(blankLevels(1)).ok).toBe(false);
    expect(buildCompetencyPayload({ name: "x", description: "", skillId: "", levels: blankLevels(2) }).ok).toBe(false);
    const ok = buildCompetencyPayload({
      name: "Focus",
      description: "",
      skillId: "s1",
      levels: [
        { label: "One", descriptor: "a" },
        { label: "Two", descriptor: "b" },
      ],
    });
    expect(ok.ok && ok.payload.skillId).toBe("s1");
    expect(ok.ok && "description" in ok.payload).toBe(false);
  });

  it("checks a profile before it is sent", () => {
    expect(buildProfilePayload({ competencyId: "", targetType: "EMPLOYEE_LEVEL", targetId: "t", requiredRank: "2" }).ok).toBe(false);
    expect(buildProfilePayload({ competencyId: "c", targetType: "ROLE", targetId: "t", requiredRank: "2" }).ok).toBe(false);
    expect(buildProfilePayload({ competencyId: "c", targetType: "WORK_PROFILE", targetId: "", requiredRank: "2" }).ok).toBe(false);
    expect(buildProfilePayload({ competencyId: "c", targetType: "WORK_PROFILE", targetId: "t", requiredRank: "0" }).ok).toBe(false);
    expect(buildProfilePayload({ competencyId: "c", targetType: "WORK_PROFILE", targetId: "t", requiredRank: "2" }).ok).toBe(true);
  });
});

describe("describeGap", () => {
  it("never reads absence as zero", () => {
    expect(describeGap(row({}))).toBe("No Empathy on record");
    expect(describeGap(row({ skillName: null }))).toBe("No skill linked");
  });

  it("says how far below, and just the level when met", () => {
    expect(describeGap(row({ status: "BELOW", heldRank: 1, heldLabel: "Beginner", gap: 2 }))).toBe("Beginner, 2 below");
    expect(describeGap(row({ status: "MET", heldRank: 4, heldLabel: "Expert", gap: 0 }))).toBe("Expert");
  });
});
