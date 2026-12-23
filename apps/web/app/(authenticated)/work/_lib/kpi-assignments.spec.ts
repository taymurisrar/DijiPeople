import {
  blankRow,
  isOverlapMessage,
  scorecardPayload,
  scorecardProblem,
  totalWeight,
} from "./kpi-assignments";

const row = (definitionId: string, weight: number | null, targetValue: number | null = 1) => ({
  ...blankRow(),
  definitionId,
  weight,
  targetValue,
});

describe("scorecard", () => {
  it("totals weights in hundredths without float drift", () => {
    expect(totalWeight([row("a", 0.1), row("b", 0.2), row("c", 99.7)])).toBe(100);
    expect(totalWeight([row("a", null)])).toBe(0);
  });

  it("explains the first problem before anything is sent", () => {
    expect(scorecardProblem([], 100, "2027-01-01")).toBe("Add at least one KPI.");
    expect(scorecardProblem([row("a", 100)], 100, "")).toBe("Choose when the scorecard starts.");
    expect(scorecardProblem([row("", 100)], 100, "2027-01-01")).toBe("Choose a KPI for every row.");
    expect(scorecardProblem([row("a", 50), row("a", 50)], 100, "2027-01-01")).toBe("Each KPI can appear once.");
    expect(scorecardProblem([row("a", null)], 100, "2027-01-01")).toBe("Enter a weight for every row.");
    expect(scorecardProblem([row("a", 100, null)], 100, "2027-01-01")).toBe("Enter a target for every row.");
    expect(scorecardProblem([row("a", 60), row("b", 39.99)], 100, "2027-01-01")).toBe(
      "The weights total 99.99; they must total 100.",
    );
    expect(scorecardProblem([row("a", 60), row("b", 40)], 100, "2027-01-01")).toBeNull();
  });

  it("builds a payload that omits what was not entered", () => {
    expect(scorecardPayload([row("a", 100, 5)], "2027-01-01", "", false)).toEqual({
      effectiveFrom: "2027-01-01",
      items: [{ definitionId: "a", weight: 100, targetValue: 5 }],
    });
    const full = scorecardPayload(
      [{ ...row("a", 100, 5), thresholdValue: 3, stretchValue: 8 }],
      "2027-01-01",
      "2027-12-31",
      true,
    );
    expect(full).toMatchObject({ effectiveTo: "2027-12-31", replaceOverlapping: true });
    expect(full.items[0]).toMatchObject({ thresholdValue: 3, stretchValue: 8 });
  });

  it("recognises the overlap refusal", () => {
    expect(isOverlapMessage("The employee already has a scorecard in those dates; choose to replace it.")).toBe(true);
    expect(isOverlapMessage("Not eligible")).toBe(false);
  });
});
