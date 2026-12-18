import {
  buildDrawPayload,
  buildMetricsQuery,
  buildSubmitPayload,
  buildWaivePayload,
  rateDetail,
  rateValue,
} from "./quality";

const criteria = [
  { key: "greeting", label: "Greeting", required: true },
  { key: "tone", label: "Tone", required: false },
];

describe("rates", () => {
  it("shows an unavailable rate as the word, never 0%", () => {
    const none = { available: false, reason: "NO_REVIEWED_SAMPLES" } as const;
    expect(rateValue(none)).toBe("Unavailable");
    expect(rateDetail(none)).toBe("No reviewed samples yet");
    expect(rateDetail({ available: false, reason: "NO_SAMPLES" })).toBe(
      "No samples in this period",
    );
  });

  it("shows the denominator behind a figure", () => {
    const r = { available: true, percent: 60, numerator: 3, denominator: 5 } as const;
    expect(rateValue(r)).toBe("60%");
    expect(rateDetail(r)).toBe("3 of 5 reviewed");
  });
});

describe("buildSubmitPayload", () => {
  const base = {
    version: 0,
    criteria,
    results: { greeting: "PASS" },
    outcome: "ACCEPTED",
    defectCategoryKey: "",
    note: "",
  };

  it("sends only what the API accepts and skips an unanswered optional criterion", () => {
    const built = buildSubmitPayload(base);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(Object.keys(built.body).sort()).toEqual(["expectedVersion", "outcome", "results"]);
    expect(built.body.results).toEqual([{ key: "greeting", result: "PASS" }]);
  });

  it("refuses an unanswered required criterion, a defect without a category, an accepted one with", () => {
    expect(buildSubmitPayload({ ...base, results: {} }).ok).toBe(false);
    expect(buildSubmitPayload({ ...base, outcome: "DEFECT" }).ok).toBe(false);
    expect(buildSubmitPayload({ ...base, defectCategoryKey: "x" }).ok).toBe(false);
    expect(buildSubmitPayload({ ...base, outcome: "" }).ok).toBe(false);
  });
});

describe("periods and waiving", () => {
  it("includes the end date whole and is UTC", () => {
    const q = new URLSearchParams(
      buildMetricsQuery({ from: "2026-03-02", to: "2026-03-08" }, "plan"),
    );
    expect(q.get("from")).toBe("2026-03-02T00:00:00.000Z");
    expect(q.get("to")).toBe("2026-03-09T00:00:00.000Z");
    expect(q.get("groupBy")).toBe("plan");
    expect(buildDrawPayload({ from: "2026-03-02", to: "2026-03-08" })).toEqual({
      from: "2026-03-02T00:00:00.000Z",
      to: "2026-03-09T00:00:00.000Z",
    });
  });

  it("needs a reason to waive", () => {
    expect(buildWaivePayload(1, " ").ok).toBe(false);
    expect(buildWaivePayload(1, "No recording")).toEqual({
      ok: true,
      body: { expectedVersion: 1, reason: "No recording" },
    });
  });
});
