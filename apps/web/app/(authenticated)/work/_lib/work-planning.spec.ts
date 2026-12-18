import {
  budgetTone,
  buildBudgetQuery,
  unavailableLabel,
  validateBudgetWindow,
} from "./work-planning";

describe("project planning helpers", () => {
  it("sends no window when none is chosen, and an end-exclusive window when one is", () => {
    expect(buildBudgetQuery({})).toBe("");
    // 12-01 to 12-03 inclusive is 12-01T00:00 up to 12-04T00:00 exclusive.
    const params = new URLSearchParams(
      buildBudgetQuery({ from: "2026-12-01", to: "2026-12-03" }),
    );
    expect(params.get("from")).toBe("2026-12-01T00:00:00.000Z");
    expect(params.get("to")).toBe("2026-12-04T00:00:00.000Z");
  });

  it("refuses a half window, a backwards window and one over 1100 days", () => {
    expect(validateBudgetWindow({ from: "", to: "" })).toBeNull();
    expect(validateBudgetWindow({ from: "2026-12-01", to: "" })).toMatch(
      /both/,
    );
    expect(
      validateBudgetWindow({ from: "2026-12-03", to: "2026-12-01" }),
    ).toMatch(/on or after/);
    expect(
      validateBudgetWindow({ from: "2020-01-01", to: "2026-12-01" }),
    ).toMatch(/1100/);
    expect(
      validateBudgetWindow({ from: "2026-11-01", to: "2026-12-01" }),
    ).toBeNull();
  });

  it("names every unavailable reason in words and falls back to Unavailable", () => {
    expect(unavailableLabel("UNAVAILABLE_NO_BUDGET")).toBe("No budget set");
    expect(unavailableLabel("SOMETHING_NEW")).toBe("Unavailable");
    expect(unavailableLabel(null)).toBe("Unavailable");
  });

  it("names the skill and retainer unavailable reasons in words", () => {
    expect(unavailableLabel("UNAVAILABLE_NO_SKILL_RECORDS")).toBe(
      "No skills are recorded for these people",
    );
    expect(unavailableLabel("UNAVAILABLE_NO_RETAINER")).toBe(
      "No retainer in force",
    );
  });

  it("pairs each status with a tone but never relies on the tone alone", () => {
    expect(budgetTone("WITHIN")).toBe("good");
    expect(budgetTone("AT_RISK")).toBe("warning");
    expect(budgetTone("EXCEEDED")).toBe("danger");
  });
});
