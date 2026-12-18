import { drillHref } from "./dashboards";
import { evidenceSummary, readingTone, READING_LABELS } from "./operations";

describe("evidenceSummary", () => {
  it("states each alert's evidence in words", () => {
    expect(
      evidenceSummary("SUSTAINED_OVERTIME", {
        overtimePercentOfCapacity: 14,
        overtimeDays: 6,
      }),
    ).toBe("14% of capacity past each day's hours, on 6 days");
    expect(
      evidenceSummary("MISSING_TIME", { missingPercentOfCapacity: 100 }),
    ).toBe("100% of scheduled time with no evidence behind it");
    expect(
      evidenceSummary("OVER_ALLOCATION", {
        loadPercent: 183,
        openItems: 3,
        unestimatedItems: 2,
      }),
    ).toBe(
      "183% of net capacity committed (3 open items, 2 without an estimate)",
    );
  });
});

describe("readings", () => {
  it("never reads an outside cause or a missing judgement as a fault", () => {
    expect(readingTone("EXTERNALLY_BLOCKED")).toBe("info");
    expect(readingTone("BLOCKER_CAUSE_NOT_JUDGED")).toBe("muted");
    expect(READING_LABELS.EXTERNALLY_BLOCKED).toMatch(/outside their control/);
  });
});

describe("the drills the operations center opens", () => {
  it("carry the filters the lists read", () => {
    expect(
      drillHref({
        route: "/work/blockers",
        query: { status: "OPEN", workOwnerEmployeeId: "e1", cause: "EXTERNAL" },
      }),
    ).toBe("/work/blockers?status=OPEN&workOwnerEmployeeId=e1&cause=EXTERNAL");
  });
});
