import {
  buildUtilizationQuery,
  percentLabel,
  unavailableReasonLabel,
  validateUtilizationPeriod,
} from "./utilization";

describe("utilization helpers", () => {
  it("never shows a missing denominator as zero percent", () => {
    expect(percentLabel(null)).toBe("Unavailable");
    expect(percentLabel(0)).toBe("0%");
    expect(percentLabel(75)).toBe("75%");
    expect(unavailableReasonLabel("UNAVAILABLE_NO_CAPACITY")).toBe(
      "No capacity in this period",
    );
    expect(unavailableReasonLabel(null)).toBeNull();
  });

  it("sends an inclusive date range as the API's half-open instants, with the filters", () => {
    const query = new URLSearchParams(
      buildUtilizationQuery({
        from: "2026-11-30",
        to: "2026-11-30",
        teamId: "t1",
        employeeId: "e1",
      }),
    );
    expect(query.get("from")).toBe("2026-11-30T00:00:00.000Z");
    expect(query.get("to")).toBe("2026-12-01T00:00:00.000Z");
    expect(query.get("teamId")).toBe("t1");
    expect(query.get("employeeId")).toBe("e1");
    expect(query.has("projectId")).toBe(false);
  });

  it("refuses an empty, reversed or over-long period before sending it", () => {
    expect(validateUtilizationPeriod({ from: "", to: "2026-01-01" })).not.toBeNull();
    expect(
      validateUtilizationPeriod({ from: "2026-02-01", to: "2026-01-01" }),
    ).not.toBeNull();
    expect(
      validateUtilizationPeriod({ from: "2026-01-01", to: "2026-04-04" }),
    ).not.toBeNull(); // 94 days
    expect(
      validateUtilizationPeriod({ from: "2026-01-01", to: "2026-04-03" }),
    ).toBeNull(); // 93 days
  });
});
