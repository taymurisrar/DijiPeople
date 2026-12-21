import {
  buildClosePayload,
  buildReportPayload,
  buildScheduleEditPayload,
  buildSchedulePayload,
  outcomeOptionsFor,
  reportStatusTone,
  type AssetReport,
  type MaintenanceSchedule,
} from "./asset-care";

const base = {
  assetId: "a1",
  kind: "DAMAGE" as const,
  severity: "MEDIUM" as const,
  description: "The screen cracked when the bag fell",
  occurredOn: "2026-12-20",
  today: "2026-12-21",
};

describe("report payload", () => {
  it("trims and sends exactly the accepted fields", () => {
    const built = buildReportPayload({ ...base, description: "  The screen cracked when the bag fell  " });
    expect(built).toEqual({
      ok: true,
      body: {
        assetId: "a1",
        kind: "DAMAGE",
        severity: "MEDIUM",
        description: "The screen cracked when the bag fell",
        occurredOn: "2026-12-20",
      },
    });
  });
  it("refuses a future day, a short description and a missing asset", () => {
    expect(buildReportPayload({ ...base, occurredOn: "2026-12-22" }).ok).toBe(false);
    expect(buildReportPayload({ ...base, description: "broken" }).ok).toBe(false);
    expect(buildReportPayload({ ...base, assetId: "" }).ok).toBe(false);
    expect(buildReportPayload({ ...base, occurredOn: "" }).ok).toBe(false);
  });
});

describe("close payload and outcomes", () => {
  it("needs an outcome and a note", () => {
    expect(buildClosePayload({ expectedVersion: 2, outcome: "", note: "ok then" }).ok).toBe(false);
    expect(buildClosePayload({ expectedVersion: 2, outcome: "REPAIRED", note: "x" }).ok).toBe(false);
    expect(buildClosePayload({ expectedVersion: 2, outcome: "REPAIRED", note: " Screen replaced " })).toEqual({
      ok: true,
      body: { expectedVersion: 2, outcome: "REPAIRED", note: "Screen replaced" },
    });
  });
  it("offers only the outcomes that fit the kind", () => {
    expect(outcomeOptionsFor("LOSS").map((o) => o.value)).toEqual(["RECOVERED", "REPLACED", "WRITTEN_OFF", "NO_ACTION"]);
    expect(outcomeOptionsFor("DAMAGE").map((o) => o.value)).toEqual(["REPAIRED", "REPLACED", "WRITTEN_OFF", "NO_ACTION"]);
  });
});

describe("schedule payloads", () => {
  const input = {
    assetId: "a1",
    type: "PREVENTIVE" as const,
    title: " Battery service ",
    intervalDays: 30,
    firstDueOn: "2026-12-25",
    leadDays: null,
    today: "2026-12-21",
  };
  it("defaults the lead time to seven days and trims the name", () => {
    expect(buildSchedulePayload(input)).toEqual({
      ok: true,
      body: { assetId: "a1", type: "PREVENTIVE", title: "Battery service", intervalDays: 30, firstDueOn: "2026-12-25", leadDays: 7 },
    });
  });
  it("refuses a past first date and an interval outside 1 to 3650", () => {
    expect(buildSchedulePayload({ ...input, firstDueOn: "2026-12-20" }).ok).toBe(false);
    expect(buildSchedulePayload({ ...input, intervalDays: 0 }).ok).toBe(false);
    expect(buildSchedulePayload({ ...input, intervalDays: 3651 }).ok).toBe(false);
    expect(buildSchedulePayload({ ...input, intervalDays: null }).ok).toBe(false);
    expect(buildSchedulePayload({ ...input, leadDays: 91 }).ok).toBe(false);
  });
  it("sends only what changed, with the version it was read at", () => {
    const before: MaintenanceSchedule = {
      id: "s1", assetId: "a1", type: "PREVENTIVE", title: "Battery service", intervalDays: 30,
      nextDueOn: "2026-12-25", leadDays: 7, isActive: true, version: 3, asset: { key: "K", name: "N" },
    };
    expect(buildScheduleEditPayload(before, { title: "Battery service", intervalDays: 30, leadDays: 7 }).ok).toBe(false);
    expect(buildScheduleEditPayload(before, { title: "Battery service", intervalDays: 60, leadDays: 7 })).toEqual({
      ok: true,
      body: { expectedVersion: 3, intervalDays: 60 },
    });
  });
});

describe("report tone", () => {
  const report = (over: Partial<AssetReport>): AssetReport => ({
    id: "r", assetId: "a", kind: "LOSS", severity: "LOW", description: "d", occurredOn: "2026-12-20",
    status: "OPEN", outcome: null, closureNote: null, incidentId: null, version: 0, asset: { key: "K", name: "N" }, ...over,
  });
  it("is danger for an open serious report, warning for a minor one, muted once closed", () => {
    expect(reportStatusTone(report({ severity: "CRITICAL" }))).toBe("danger");
    expect(reportStatusTone(report({ severity: "LOW" }))).toBe("warning");
    expect(reportStatusTone(report({ status: "CLOSED" }))).toBe("muted");
  });
});
