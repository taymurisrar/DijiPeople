import {
  buildOpenPayload,
  buildWaivePayload,
  clearanceItemTone,
  clearanceSummary,
  type ClearanceCase,
} from "./clearance";

const base: ClearanceCase = {
  id: "c1",
  employeeName: "Sam",
  forMe: false,
  kind: "TERMINATION",
  effectiveOn: "2026-12-31",
  status: "OPEN",
  completedAt: null,
  items: [],
  openItems: 0,
  ready: true,
  can: { waive: true, complete: true },
};
const item = (state: "OPEN" | "CLEARED" | "WAIVED") => ({
  id: state,
  kind: "ASSET" as const,
  label: "x",
  state,
  waiver: null,
});

describe("clearanceSummary", () => {
  it("says where the case stands", () => {
    expect(clearanceSummary({ ...base, status: "COMPLETE" })).toBe("Complete");
    expect(clearanceSummary(base)).toBe("Nothing to clear");
    expect(
      clearanceSummary({ ...base, items: [item("OPEN"), item("CLEARED")], openItems: 1, ready: false }),
    ).toBe("1 of 2 still open");
    expect(clearanceSummary({ ...base, items: [item("WAIVED")], openItems: 0 })).toBe("Ready to finish");
  });
});

describe("payloads", () => {
  it("open needs a person and a date, and sends only those", () => {
    expect(buildOpenPayload({ employeeId: "", kind: "TERMINATION", effectiveOn: "2026-12-31" }).ok).toBe(false);
    expect(buildOpenPayload({ employeeId: "e", kind: "TERMINATION", effectiveOn: "31/12/2026" }).ok).toBe(false);
    expect(buildOpenPayload({ employeeId: "e", kind: "TRANSFER", effectiveOn: "2026-12-31" })).toEqual({
      ok: true,
      body: { employeeId: "e", kind: "TRANSFER", effectiveOn: "2026-12-31" },
    });
  });
  it("a waiver needs a trimmed reason of 10 to 500 characters", () => {
    expect(buildWaivePayload("short").ok).toBe(false);
    expect(buildWaivePayload("x".repeat(501)).ok).toBe(false);
    expect(buildWaivePayload("  written off by finance  ")).toEqual({
      ok: true,
      body: { reason: "written off by finance" },
    });
  });
  it("tones", () => {
    expect(clearanceItemTone("CLEARED")).toBe("good");
    expect(clearanceItemTone("WAIVED")).toBe("info");
    expect(clearanceItemTone("OPEN")).toBe("warning");
  });
});
