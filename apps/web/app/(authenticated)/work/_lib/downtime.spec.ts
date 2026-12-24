import { buildRoutePayload } from "./blockers";
import {
  buildCloseDowntimePayload,
  buildConfirmPayload,
  buildRejectPayload,
  buildReportDowntimePayload,
  isPendingReview,
  reviewLabel,
  buildDowntimeCausePayload,
  buildDowntimeSummaryQuery,
  buildRecordDowntimePayload,
  buildVoidPayload,
} from "./downtime";

const base = {
  assetName: "Press 7",
  assetCode: "",
  kind: "EQUIPMENT_FAILURE",
  reason: "Pump failed",
  startsAt: "2026-03-03T10:00",
  endsAt: "",
  scheduleId: "",
  employeeIds: ["e1"],
};

describe("buildRecordDowntimePayload", () => {
  it("sends only what the API accepts, with no cause and no tenant", () => {
    const built = buildRecordDowntimePayload(base);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(Object.keys(built.body).sort()).toEqual([
      "assetName",
      "employeeIds",
      "kind",
      "reason",
      "startsAt",
    ]);
  });

  it("refuses an end before the start, a missing asset and nobody affected", () => {
    expect(
      buildRecordDowntimePayload({ ...base, endsAt: "2026-03-03T09:00" }),
    ).toMatchObject({ ok: false });
    expect(buildRecordDowntimePayload({ ...base, assetName: " " })).toMatchObject({ ok: false });
    expect(buildRecordDowntimePayload({ ...base, employeeIds: [] })).toMatchObject({ ok: false });
    expect(buildRecordDowntimePayload({ ...base, kind: "" })).toMatchObject({ ok: false });
  });
});

describe("downtime helpers", () => {
  it("closing needs an end after the start", () => {
    const start = new Date("2026-03-03T10:00").toISOString();
    expect(buildCloseDowntimePayload("", start)).toMatchObject({ ok: false });
    expect(buildCloseDowntimePayload("2026-03-03T09:00", start)).toMatchObject({ ok: false });
    expect(buildCloseDowntimePayload("2026-03-03T11:00", start)).toMatchObject({ ok: true });
  });

  it("a void and a cause carry their words", () => {
    expect(buildVoidPayload(" ")).toMatchObject({ ok: false });
    expect(buildVoidPayload("Wrong asset")).toEqual({ ok: true, body: { reason: "Wrong asset" } });
    expect(buildDowntimeCausePayload({ cause: "NOPE", note: "" })).toMatchObject({ ok: false });
    expect(buildDowntimeCausePayload({ cause: "MANAGEMENT", note: "" })).toEqual({
      ok: true,
      body: { cause: "MANAGEMENT" },
    });
  });

  it("the summary includes the whole end date", () => {
    const q = new URLSearchParams(
      buildDowntimeSummaryQuery({ from: "2026-03-02", to: "2026-03-08" }),
    );
    expect(q.get("from")).toBe("2026-03-02T00:00:00.000Z");
    expect(q.get("to")).toBe("2026-03-09T00:00:00.000Z");
  });
});

describe("buildRoutePayload", () => {
  const current = { routedTeamId: "t1", ownerEmployeeId: null };
  it("sends only what changed and always the reason", () => {
    expect(
      buildRoutePayload({ current, teamId: "t2", ownerEmployeeId: "", dueDate: "", reason: "Facilities owns it" }),
    ).toEqual({ ok: true, body: { teamId: "t2", reason: "Facilities owns it" } });
  });
  it("refuses no change and a missing reason", () => {
    expect(
      buildRoutePayload({ current, teamId: "t1", ownerEmployeeId: "", dueDate: "", reason: "Nothing" }),
    ).toMatchObject({ ok: false });
    expect(
      buildRoutePayload({ current, teamId: "t2", ownerEmployeeId: "", dueDate: "", reason: "x" }),
    ).toMatchObject({ ok: false });
  });
});

describe("buildRecordDowntimePayload with a register asset", () => {
  it("sends the asset id and not the free-text name or code", () => {
    const built = buildRecordDowntimePayload({
      ...base,
      assetId: "a1",
      assetName: "",
      assetCode: "X-1",
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.body.assetId).toBe("a1");
    expect(built.body).not.toHaveProperty("assetName");
    expect(built.body).not.toHaveProperty("assetCode");
  });

  it("still needs a name when no register asset is chosen", () => {
    expect(buildRecordDowntimePayload({ ...base, assetName: " " }).ok).toBe(false);
  });
});

describe("downtime review payloads", () => {
  const report = {
    assetName: "Press 7",
    assetCode: "",
    kind: "EQUIPMENT_FAILURE",
    reason: "Pump failed",
    startsAt: "2026-03-03T10:00",
    endsAt: "2026-03-03T12:00",
  };

  it("sends a report that names no people, no work and no status", () => {
    const built = buildReportDowntimePayload(report);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(Object.keys(built.body).sort()).toEqual([
      "assetName",
      "endsAt",
      "kind",
      "reason",
      "startsAt",
    ]);
  });

  it("requires an end, and refuses an end before the start", () => {
    expect(buildReportDowntimePayload({ ...report, endsAt: "" })).toMatchObject({ ok: false });
    expect(buildReportDowntimePayload({ ...report, endsAt: "2026-03-03T09:00" })).toMatchObject({
      ok: false,
    });
  });

  it("requires a note to reject and none to confirm", () => {
    expect(buildRejectPayload(" ")).toMatchObject({ ok: false });
    expect(buildRejectPayload("Not the outage I saw")).toMatchObject({ ok: true });
    expect(buildConfirmPayload("")).toEqual({ ok: true, body: {} });
  });

  it("marks only an active pending report for review", () => {
    expect(isPendingReview({ status: "ACTIVE", reviewStatus: "PENDING_REVIEW" })).toBe(true);
    expect(isPendingReview({ status: "VOIDED", reviewStatus: "PENDING_REVIEW" })).toBe(false);
    expect(isPendingReview({ status: "ACTIVE", reviewStatus: "CONFIRMED" })).toBe(false);
    expect(reviewLabel("PENDING_REVIEW")).toBe("Pending review");
  });
});
