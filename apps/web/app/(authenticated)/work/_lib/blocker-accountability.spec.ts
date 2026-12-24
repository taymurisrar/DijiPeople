import {
  MAX_TREND_DAYS,
  actionStatusTone,
  bucketLabel,
  buildResolveByDecisionPayload,
  buildTrendsQuery,
  causeClassLabel,
  causeClassTone,
  decisionStatusTone,
  defaultTrendPeriod,
  notVisibleLabel,
  openActionsLabel,
  orderedTrendCauses,
  repeatDrillQuery,
  resolutionLabel,
  resolvingDecisions,
  trendsAreEmpty,
  validateTrendPeriod,
  type BlockerLinks,
  type BlockerTrends,
} from "./blocker-accountability";
import { BLOCKER_CAUSES, buildBlockersQuery } from "./blockers";

describe("hidden counts", () => {
  it("counts what the caller cannot see and says nothing when nothing is hidden", () => {
    expect(notVisibleLabel(0, "decision")).toBeNull();
    expect(notVisibleLabel(1, "decision")).toBe("1 decision not visible");
    expect(notVisibleLabel(2, "action")).toBe("2 actions not visible");
  });
});

describe("resolving by decision", () => {
  const links: BlockerLinks = {
    blockerId: "b",
    hiddenDecisions: 0,
    hiddenActions: 0,
    decisions: [
      { id: "d1", status: "DECIDED" },
      { id: "d2", status: "PROPOSED" },
      { id: "d3", status: "REVERSED" },
    ].map((d) => ({
      ...d,
      title: d.id,
      decision: "x",
      decidedAt: "2026-03-01T00:00:00Z",
      ownerEmployeeId: null,
      ownerName: null,
      openActionCount: 0,
      actions: [],
    })),
  };

  it("offers only decided decisions", () => {
    expect(resolvingDecisions(links).map((d) => d.id)).toEqual(["d1"]);
    expect(resolvingDecisions(null)).toEqual([]);
  });

  it("sends the decision only when one is chosen", () => {
    expect(
      buildResolveByDecisionPayload({ resolution: "  Done  ", decisionId: "" }),
    ).toEqual({ ok: true, body: { resolution: "Done" } });
    expect(
      buildResolveByDecisionPayload({ resolution: "Done", decisionId: "d1" }),
    ).toEqual({ ok: true, body: { resolution: "Done", resolvedByDecisionId: "d1" } });
    expect(buildResolveByDecisionPayload({ resolution: "ab", decisionId: "d1" }).ok).toBe(false);
  });

  it("says in words how many actions are open", () => {
    expect(openActionsLabel({ openActionCount: 0 })).toBe("All actions done");
    expect(openActionsLabel({ openActionCount: 1 })).toBe("1 action still open");
    expect(openActionsLabel({ openActionCount: 3 })).toBe("3 actions still open");
  });

  it("never carries a status by colour alone", () => {
    expect(decisionStatusTone("DECIDED")).toBe("good");
    expect(actionStatusTone("DONE", false)).toBe("good");
    expect(actionStatusTone("OPEN", true)).toBe("danger");
    expect(actionStatusTone("OPEN", false)).toBe("warning");
  });
});

describe("trend requests", () => {
  it("asks for an inclusive day range as an exclusive UTC end", () => {
    expect(
      buildTrendsQuery({ from: "2026-03-02", to: "2026-03-29", bucket: "WEEK" }),
    ).toBe(
      "from=2026-03-02T00%3A00%3A00.000Z&to=2026-03-30T00%3A00%3A00.000Z&bucket=WEEK",
    );
  });

  it("validates the period before asking", () => {
    expect(validateTrendPeriod({ from: "", to: "2026-03-01" })).toBe(
      "Choose both dates for the period.",
    );
    expect(validateTrendPeriod({ from: "2026-03-02", to: "2026-03-01" })).toBe(
      "The period must end on or after it starts.",
    );
    expect(validateTrendPeriod({ from: "2026-03-01", to: "2026-03-01" })).toBeNull();
    // 365 inclusive days is the limit.
    expect(validateTrendPeriod({ from: "2025-03-31", to: "2026-03-30" })).toBeNull();
    expect(validateTrendPeriod({ from: "2025-03-30", to: "2026-03-30" })).toBe(
      `Choose a period of at most ${MAX_TREND_DAYS} days.`,
    );
  });

  it("defaults to the twelve weeks ending today", () => {
    const p = defaultTrendPeriod(new Date(2026, 2, 30));
    expect(p.to).toBe("2026-03-30");
    expect(validateTrendPeriod(p)).toBeNull();
  });

  it("builds the drill-through for the list", () => {
    expect(repeatDrillQuery(["a", "b"])).toBe("ids=a%2Cb&take=100");
    expect(buildBlockersQuery({ ids: ["a", "b"], status: "" })).toContain("ids=a%2Cb");
    expect(buildBlockersQuery({ status: "OPEN" })).not.toContain("ids=");
  });
});

describe("trend figures in words", () => {
  const base = {
    raised: 0,
    open: 0,
    resolved: 0,
    cancelled: 0,
    escalated: 0,
    escalationLevels: 0,
    meanResolutionMinutes: null,
    medianResolutionMinutes: null,
    blockedMinutes: 0,
    byCause: [],
    byCategory: [],
    byCauseClass: [],
  };

  it("labels a bucket partial where the period cuts it", () => {
    expect(bucketLabel({ start: "2026-03-02T00:00:00.000Z", partial: false })).toBe(
      "2026-03-02",
    );
    expect(bucketLabel({ start: "2026-03-02T00:00:00.000Z", partial: true })).toBe(
      "2026-03-02 (partial)",
    );
  });

  it("reports unavailable instead of zero when nothing resolved", () => {
    expect(resolutionLabel(null)).toBe("Unavailable: nothing resolved in the period");
    expect(resolutionLabel(142.5)).toBe("2h 23m");
    expect(trendsAreEmpty({ totals: base } as Pick<BlockerTrends, "totals">)).toBe(true);
    expect(
      trendsAreEmpty({ totals: { ...base, blockedMinutes: 5 } } as Pick<BlockerTrends, "totals">),
    ).toBe(false);
  });

  it("keeps every cause present, UNDETERMINED included, and never moves a count", () => {
    const rows = orderedTrendCauses([
      { key: "EXTERNAL", count: 2, blockedMinutes: 10 },
      { key: "UNDETERMINED", count: 1, blockedMinutes: 5 },
    ]);
    expect(rows.map((r) => r.key)).toEqual([...BLOCKER_CAUSES]);
    expect(rows.find((r) => r.key === "UNDETERMINED")).toEqual({
      key: "UNDETERMINED",
      count: 1,
      blockedMinutes: 5,
    });
    expect(rows.find((r) => r.key === "MANAGEMENT")?.count).toBe(0);
  });

  it("labels the three classes with text and a distinct tone each", () => {
    expect(causeClassLabel("UNDETERMINED")).toBe("Cause not determined");
    expect(causeClassLabel("CONTROLLABLE_BY_WORKERS")).toBe(
      "Controllable by workers or team",
    );
    expect(causeClassLabel("EXTERNAL_OR_MANAGEMENT")).toBe("External or management");
    const tones = new Set(
      ["UNDETERMINED", "CONTROLLABLE_BY_WORKERS", "EXTERNAL_OR_MANAGEMENT"].map(
        causeClassTone,
      ),
    );
    expect(tones.size).toBe(3);
  });
});
