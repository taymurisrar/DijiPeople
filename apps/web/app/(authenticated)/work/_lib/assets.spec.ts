import {
  assigneeLabel,
  buildAssetsQuery,
  buildAssignPayload,
  buildCompleteMaintenancePayload,
  buildCreateAssetPayload,
  buildPlanMaintenancePayload,
  buildReasonPayload,
  type AssetAssignment,
} from "./assets";

describe("buildCreateAssetPayload", () => {
  it("sends only the fields the API accepts, with no tenant and no status", () => {
    const built = buildCreateAssetPayload({
      key: " PRESS-7 ",
      name: "Press 7",
      category: "",
      locationId: "",
    });
    expect(built).toEqual({ ok: true, body: { key: "PRESS-7", name: "Press 7" } });
  });

  it("refuses a code the API would refuse", () => {
    expect(buildCreateAssetPayload({ key: "a", name: "Press", category: "", locationId: "" }).ok).toBe(false);
    expect(buildCreateAssetPayload({ key: "bad code", name: "Press", category: "", locationId: "" }).ok).toBe(false);
  });

  it("keeps a category and a site when given", () => {
    const built = buildCreateAssetPayload({ key: "P7", name: "Press", category: "Press", locationId: "loc-1" });
    expect(built.ok && Object.keys(built.body).sort()).toEqual(["category", "key", "locationId", "name"]);
  });
});

describe("buildAssignPayload", () => {
  it("needs a kind and an assignee", () => {
    expect(buildAssignPayload({ assigneeKind: "", assigneeId: "x", startsAt: "" }).ok).toBe(false);
    expect(buildAssignPayload({ assigneeKind: "TEAM", assigneeId: "", startsAt: "" }).ok).toBe(false);
    expect(buildAssignPayload({ assigneeKind: "TEAM", assigneeId: "t1", startsAt: "" })).toEqual({
      ok: true,
      body: { assigneeKind: "TEAM", assigneeId: "t1" },
    });
  });
});

describe("maintenance payloads", () => {
  it("plans with a date and completes with a date", () => {
    expect(buildPlanMaintenancePayload({ type: "PREVENTIVE", plannedFor: "", notes: "" }).ok).toBe(false);
    expect(buildPlanMaintenancePayload({ type: "NOPE", plannedFor: "2026-03-03T10:00", notes: "" }).ok).toBe(false);
    expect(buildCompleteMaintenancePayload({ performedAt: "", notes: "" }).ok).toBe(false);
    const done = buildCompleteMaintenancePayload({ performedAt: "2026-03-03T10:00", notes: " ok " });
    expect(done.ok && done.body.notes).toBe("ok");
  });

  it("asks for a reason of at least three characters", () => {
    expect(buildReasonPayload("no", "Say why.")).toEqual({ ok: false, message: "Say why." });
    expect(buildReasonPayload(" scrapped ", "Say why.")).toEqual({ ok: true, body: { reason: "scrapped" } });
  });
});

describe("buildAssetsQuery and assigneeLabel", () => {
  it("builds the query", () => {
    expect(buildAssetsQuery({ status: "ACTIVE" })).toBe("status=ACTIVE&take=50");
  });

  it("never names an assignee outside the caller's reach", () => {
    const hidden = {
      assigneeKind: "EMPLOYEE",
      assigneeName: null,
      assigneeHidden: true,
    } as AssetAssignment;
    expect(assigneeLabel(hidden)).toBe("Assigned to someone outside your reach");
    expect(assigneeLabel(null)).toBe("Unassigned");
  });
});
