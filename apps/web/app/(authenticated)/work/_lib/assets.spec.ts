import {
  assigneeLabel,
  buildAssetsQuery,
  buildAssignPayload,
  buildCompleteMaintenancePayload,
  buildCreateAssetPayload,
  buildReturnPayload,
  buildTransferPayload,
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

describe("workforce equipment payloads (WP-14.S1)", () => {
  const base = { key: "LT-1", name: "Laptop", category: "", locationId: "" };

  it("sends kind, serial, condition and UTC dates, nothing the API would refuse", () => {
    const built = buildCreateAssetPayload({
      ...base,
      kind: "LAPTOP",
      serialNumber: " SN-1 ",
      condition: "NEW",
      purchaseDate: "2026-01-15",
      warrantyExpiresOn: "2029-01-15",
    });
    expect(built).toEqual({
      ok: true,
      body: {
        key: "LT-1",
        name: "Laptop",
        kind: "LAPTOP",
        serialNumber: "SN-1",
        condition: "NEW",
        purchaseDate: "2026-01-15T00:00:00.000Z",
        warrantyExpiresOn: "2029-01-15T00:00:00.000Z",
      },
    });
  });

  it("drops every cost field unless the caller may record cost", () => {
    const input = { ...base, purchaseCost: "1250.50", currencyCode: "qar", supplier: "Acme" };
    expect(buildCreateAssetPayload(input, false)).toEqual({
      ok: true,
      body: { key: "LT-1", name: "Laptop" },
    });
    expect(buildCreateAssetPayload(input, true)).toEqual({
      ok: true,
      body: {
        key: "LT-1",
        name: "Laptop",
        purchaseCost: 1250.5,
        currencyCode: "QAR",
        supplier: "Acme",
      },
    });
  });

  it("refuses a bad kind, condition, serial, cost or currency", () => {
    expect(buildCreateAssetPayload({ ...base, kind: "SPACESHIP" }).ok).toBe(false);
    expect(buildCreateAssetPayload({ ...base, condition: "MINT" }).ok).toBe(false);
    expect(buildCreateAssetPayload({ ...base, serialNumber: "x" }).ok).toBe(false);
    expect(buildCreateAssetPayload({ ...base, purchaseCost: "-1", currencyCode: "QAR" }, true).ok).toBe(false);
    expect(buildCreateAssetPayload({ ...base, purchaseCost: "1.234", currencyCode: "QAR" }, true).ok).toBe(false);
    expect(buildCreateAssetPayload({ ...base, purchaseCost: "5", currencyCode: "" }, true).ok).toBe(false);
  });

  it("needs a condition to return and a holder plus condition to transfer", () => {
    expect(buildReturnPayload({ condition: "", note: "" }).ok).toBe(false);
    expect(buildReturnPayload({ condition: "DAMAGED", note: " cracked " })).toEqual({
      ok: true,
      body: { condition: "DAMAGED", note: "cracked" },
    });
    expect(buildTransferPayload({ assigneeKind: "TEAM", assigneeId: "", condition: "GOOD", note: "" }).ok).toBe(false);
    expect(buildTransferPayload({ assigneeKind: "TEAM", assigneeId: "t1", condition: "", note: "" }).ok).toBe(false);
    expect(buildTransferPayload({ assigneeKind: "TEAM", assigneeId: "t1", condition: "FAIR", note: "" })).toEqual({
      ok: true,
      body: { assigneeKind: "TEAM", assigneeId: "t1", condition: "FAIR" },
    });
  });

  it("passes the condition handed over when issuing", () => {
    const built = buildAssignPayload({ assigneeKind: "EMPLOYEE", assigneeId: "e1", startsAt: "", condition: "GOOD" });
    expect(built).toEqual({ ok: true, body: { assigneeKind: "EMPLOYEE", assigneeId: "e1", condition: "GOOD" } });
  });
});

describe("holder guard on return and transfer", () => {
  it("quotes the assignment the screen showed, so a stale view is refused by the API", () => {
    expect(buildReturnPayload({ condition: "GOOD", note: "", expectedAssignmentId: "a-1" })).toEqual({
      ok: true,
      body: { condition: "GOOD", expectedAssignmentId: "a-1" },
    });
    const moved = buildTransferPayload({
      assigneeKind: "TEAM",
      assigneeId: "t1",
      condition: "FAIR",
      note: "",
      expectedAssignmentId: "a-1",
    });
    expect(moved.ok && moved.body.expectedAssignmentId).toBe("a-1");
  });
});
