import {
  accessStatusTone,
  buildNotePayload,
  buildReasonPayload,
  buildReferencePayload,
  buildRequestPayload,
  buildResourceEdit,
  buildResourcePayload,
  buildCredentialPayload,
  buildDispatchPayload,
  canSendToProvider,
  nextStepLabel,
  parseScript,
  providerLabel,
  type AccessRequest,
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
  providerKey: "manual",
  providerConfig: null,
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
      buildResourcePayload({ key: "bad key", name: "x", kind: "VPN", description: "", ownerEmployeeId: "", provisionerEmployeeId: "", providerKey: "manual", script: "" }).ok,
    ).toBe(false);
    expect(
      buildResourcePayload({ key: "VPN-1", name: " Office VPN ", kind: "VPN", description: "", ownerEmployeeId: "e1", provisionerEmployeeId: "", providerKey: "manual", script: "" }),
    ).toEqual({ ok: true, body: { providerKey: "manual", key: "VPN-1", name: "Office VPN", kind: "VPN", ownerEmployeeId: "e1" } });
  });
  it("an edit carries the shown version and only the changes, null for a cleared owner", () => {
    const same = { name: "Payroll system", kind: "APPLICATION" as const, description: "", ownerEmployeeId: "e1", provisionerEmployeeId: "", providerKey: "manual", script: "" };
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

describe("provider fields", () => {
  const base = { key: "VPN-1", name: "VPN", kind: "VPN" as const, description: "", ownerEmployeeId: "", provisionerEmployeeId: "" };
  it("settings travel only with the testing provider, as upper case answers", () => {
    expect(buildResourcePayload({ ...base, providerKey: "manual", script: "CONFIRMED" })).toEqual({
      ok: true,
      body: { providerKey: "manual", key: "VPN-1", name: "VPN", kind: "VPN" },
    });
    expect(buildResourcePayload({ ...base, providerKey: "mock", script: "lost_response, confirmed" })).toEqual({
      ok: true,
      body: {
        providerKey: "mock",
        providerConfig: { script: ["LOST_RESPONSE", "CONFIRMED"] },
        key: "VPN-1",
        name: "VPN",
        kind: "VPN",
      },
    });
    expect(buildResourcePayload({ ...base, providerKey: "mock", script: "" }).ok).toBe(false);
    expect(buildResourcePayload({ ...base, providerKey: "mock", script: "EXPLODE" }).ok).toBe(false);
    expect(parseScript("A,".repeat(11)).ok).toBe(false);
  });
  it("an edit sends the provider only when it or its answers changed", () => {
    const input = { name: "Payroll system", kind: "APPLICATION" as const, description: "", ownerEmployeeId: "e1", provisionerEmployeeId: "" };
    expect(buildResourceEdit(resource, { ...input, providerKey: "mock", script: "CONFIRMED" })).toEqual({
      ok: true,
      body: { expectedVersion: 3, providerKey: "mock", providerConfig: { script: ["CONFIRMED"] } },
    });
    const mock = { ...resource, providerKey: "mock", providerConfig: { script: ["CONFIRMED"] } };
    expect(buildResourceEdit(mock, { ...input, providerKey: "mock", script: "confirmed" }).ok).toBe(false);
    expect(buildResourceEdit(mock, { ...input, providerKey: "manual", script: "CONFIRMED" })).toEqual({
      ok: true,
      body: { expectedVersion: 3, providerKey: "manual" },
    });
  });
});

describe("sending to a provider", () => {
  const request = (over: Partial<AccessRequest>, providerKey = "mock", confirm = true) =>
    ({
      id: "q1",
      status: "PROVISION_PENDING",
      resource: { providerKey },
      can: { confirmProvisioned: confirm },
      ...over,
    }) as unknown as AccessRequest;
  it("is offered only to the provisioner, only for a real provider, only while waiting", () => {
    expect(canSendToProvider(request({}))).toBe(true);
    expect(canSendToProvider(request({ status: "REVOKE_PENDING" }))).toBe(true);
    expect(canSendToProvider(request({}, "manual"))).toBe(false);
    expect(canSendToProvider(request({}, "mock", false))).toBe(false);
    expect(canSendToProvider(request({ status: "APPROVED" }))).toBe(false);
  });
  it("names the operation from the status", () => {
    expect(buildDispatchPayload({ id: "q1", status: "PROVISION_PENDING" })).toEqual({
      ok: true,
      body: { requestId: "q1", operation: "PROVISION" },
    });
    expect(buildDispatchPayload({ id: "q1", status: "REVOKE_PENDING" })).toEqual({
      ok: true,
      body: { requestId: "q1", operation: "REVOKE" },
    });
    expect(buildDispatchPayload({ id: "q1", status: "APPROVED" }).ok).toBe(false);
  });
  it("labels a provider by its catalogue name, else its key", () => {
    expect(providerLabel([{ key: "mock", label: "Mock (testing)" }], "mock")).toBe("Mock (testing)");
    expect(providerLabel([], "okta")).toBe("okta");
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

describe("buildCredentialPayload", () => {
  it("needs a provider and a label of 3 to 80 characters, trimmed", () => {
    expect(buildCredentialPayload({ providerKey: "", label: "Okta prod" }).ok).toBe(false);
    expect(buildCredentialPayload({ providerKey: "mock", label: "ab" }).ok).toBe(false);
    expect(buildCredentialPayload({ providerKey: "mock", label: "x".repeat(81) }).ok).toBe(false);
    expect(buildCredentialPayload({ providerKey: "mock", label: "  Okta prod " })).toEqual({
      ok: true,
      body: { providerKey: "mock", label: "Okta prod" },
    });
  });
});
