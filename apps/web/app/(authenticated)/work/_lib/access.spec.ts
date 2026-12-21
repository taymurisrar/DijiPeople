import {
  accessStatusTone,
  buildNotePayload,
  buildReasonPayload,
  buildReferencePayload,
  buildRequestPayload,
  buildResourceEdit,
  buildResourcePayload,
  nextStepLabel,
  type AccessResource,
} from "./access";

const resource: AccessResource = {
  id: "r1",
  key: "PAYROLL",
  name: "Payroll system",
  kind: "APPLICATION",
  description: null,
  ownerEmployeeId: "e1",
  ownerName: "Ola",
  provisionerEmployeeId: null,
  provisionerName: null,
  archived: false,
  version: 3,
};

describe("buildRequestPayload", () => {
  it("needs a resource and a reason of at least 10 characters, and omits an empty person", () => {
    expect(buildRequestPayload({ resourceId: "", employeeId: "", justification: "long enough text" }).ok).toBe(false);
    expect(buildRequestPayload({ resourceId: "r", employeeId: "", justification: "too short" }).ok).toBe(false);
    expect(buildRequestPayload({ resourceId: "r", employeeId: "", justification: "  to run the payroll  " })).toEqual({
      ok: true,
      body: { resourceId: "r", justification: "to run the payroll" },
    });
    expect(buildRequestPayload({ resourceId: "r", employeeId: "e", justification: "x".repeat(10) })).toEqual({
      ok: true,
      body: { resourceId: "r", employeeId: "e", justification: "x".repeat(10) },
    });
    expect(buildRequestPayload({ resourceId: "r", employeeId: "", justification: "x".repeat(1001) }).ok).toBe(false);
  });
});

describe("notes, reasons and references", () => {
  it("a required note cannot be blank, an optional one is omitted", () => {
    expect(buildNotePayload("  ", true).ok).toBe(false);
    expect(buildNotePayload("  ", false)).toEqual({ ok: true, body: {} });
    expect(buildNotePayload(" no ", true)).toEqual({ ok: true, body: { note: "no" } });
    expect(buildNotePayload("x".repeat(501), false).ok).toBe(false);
  });
  it("a reason needs 5 characters", () => {
    expect(buildReasonPayload("four").ok).toBe(false);
    expect(buildReasonPayload(" fives ")).toEqual({ ok: true, body: { reason: "fives" } });
  });
  it("a reference is optional and bounded", () => {
    expect(buildReferencePayload("")).toEqual({ ok: true, body: {} });
    expect(buildReferencePayload(" CHG-1 ")).toEqual({ ok: true, body: { reference: "CHG-1" } });
    expect(buildReferencePayload("x".repeat(201)).ok).toBe(false);
  });
});

describe("catalogue payloads", () => {
  it("validates the code and sends only what was filled", () => {
    expect(
      buildResourcePayload({ key: "bad key", name: "x", kind: "VPN", description: "", ownerEmployeeId: "", provisionerEmployeeId: "" }).ok,
    ).toBe(false);
    expect(
      buildResourcePayload({ key: "VPN-1", name: " Office VPN ", kind: "VPN", description: "", ownerEmployeeId: "e1", provisionerEmployeeId: "" }),
    ).toEqual({ ok: true, body: { key: "VPN-1", name: "Office VPN", kind: "VPN", ownerEmployeeId: "e1" } });
  });
  it("an edit carries the shown version and only the changes, null for a cleared owner", () => {
    const same = { name: "Payroll system", kind: "APPLICATION" as const, description: "", ownerEmployeeId: "e1", provisionerEmployeeId: "" };
    expect(buildResourceEdit(resource, same).ok).toBe(false);
    expect(buildResourceEdit(resource, { ...same, ownerEmployeeId: "" })).toEqual({
      ok: true,
      body: { expectedVersion: 3, ownerEmployeeId: null },
    });
    expect(buildResourceEdit(resource, { ...same, name: "Payroll" })).toEqual({
      ok: true,
      body: { expectedVersion: 3, name: "Payroll" },
    });
  });
});

describe("status", () => {
  it("tones and next steps", () => {
    expect(accessStatusTone("PROVISIONED")).toBe("good");
    expect(accessStatusTone("REJECTED")).toBe("muted");
    expect(accessStatusTone("APPROVED")).toBe("warning");
    expect(nextStepLabel("PROVISION_PENDING")).toMatch(/Confirm/);
    expect(nextStepLabel("REVOKED")).toBe("");
  });
});
