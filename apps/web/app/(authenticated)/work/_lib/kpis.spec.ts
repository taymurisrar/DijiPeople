import {
  blankVersionForm,
  describeResult,
  formProblem,
  versionPayload,
} from "./kpis";

describe("KPI form rules", () => {
  it("sends only what was filled in", () => {
    const form = { ...blankVersionForm(), expression: "  workforce.headcount  ", minSampleSize: 5 };
    expect(versionPayload(form)).toEqual({
      sourceKind: "METRIC_FORMULA",
      expression: "workforce.headcount",
      unit: "NUMBER",
      aggregation: "AVERAGE",
      direction: "NEUTRAL",
      frequency: "MONTHLY",
      minSampleSize: 5,
    });
  });

  it("leaves the formula out of a manual measure", () => {
    const payload = versionPayload({ ...blankVersionForm(), sourceKind: "MANUAL_ENTRY", expression: "ignored" });
    expect(payload).not.toHaveProperty("expression");
  });

  it("gives a reason before the request is sent", () => {
    const base = { ...blankVersionForm(), expression: "1" };
    expect(formProblem(base, "x")).toMatch(/name/);
    expect(formProblem(base, "Share")).toBeNull();
    expect(formProblem({ ...base, expression: " " })).toMatch(/formula/);
    expect(formProblem({ ...base, effectiveFrom: "2026-05-02", effectiveTo: "2026-05-01" })).toMatch(/end date/);
    expect(formProblem({ ...base, minSampleSize: 0 })).toMatch(/at least 1/);
    expect(formProblem({ ...base, sourceKind: "MANUAL_ENTRY", expression: "" })).toBeNull();
  });

  it("says why a value is not available, and never shows it as zero", () => {
    expect(describeResult({ status: "VALUE", value: "75" }, "PERCENT")).toBe("75%");
    expect(describeResult({ status: "VALUE", value: "0" }, "COUNT")).toBe("0");
    const text = describeResult({ status: "NOT_AVAILABLE", reason: "DIVISION_BY_ZERO", metrics: [] }, "COUNT");
    expect(text).toContain("Divides by zero");
    expect(text).not.toBe("0");
    expect(
      describeResult({ status: "NOT_AVAILABLE", reason: "MISSING_INPUT", metrics: ["a.b"] }, "COUNT"),
    ).toContain("a.b");
  });
});
