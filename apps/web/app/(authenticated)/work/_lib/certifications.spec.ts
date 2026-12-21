import { buildCertificatePayload, buildTypePayload } from "./certifications";

describe("certificate forms", () => {
  const base = { typeId: "t", issuer: "", number: "", issuedOn: "2026-03-01", expiresOn: "" };
  it("builds a minimal payload and refuses bad input", () => {
    expect(buildCertificatePayload(base, true)).toEqual({ ok: true, payload: { typeId: "t", issuedOn: "2026-03-01" } });
    expect(buildCertificatePayload({ ...base, typeId: "" }, true).ok).toBe(false);
    expect(buildCertificatePayload({ ...base, typeId: "" }, false).ok).toBe(true);
    expect(buildCertificatePayload({ ...base, issuedOn: "2026-02-30" }, true).ok).toBe(false);
    expect(buildCertificatePayload({ ...base, expiresOn: "2026-02-01" }, true).ok).toBe(false);
  });
  it("trims and keeps the optional fields", () => {
    expect(buildCertificatePayload({ ...base, issuer: " Red Cross ", number: " 12 ", expiresOn: "2027-03-01" }, true)).toEqual({
      ok: true,
      payload: { typeId: "t", issuedOn: "2026-03-01", issuer: "Red Cross", number: "12", expiresOn: "2027-03-01" },
    });
  });
  it("builds a type with default or custom reminder days", () => {
    expect(buildTypePayload({ name: "First aid", validityMonths: "24", offsets: "", requiresEvidence: false })).toEqual({
      ok: true,
      payload: { name: "First aid", validityMonths: 24, reminderOffsetsDays: [60, 30, 7], requiresEvidence: false },
    });
    expect(buildTypePayload({ name: "x", validityMonths: "", offsets: "", requiresEvidence: false }).ok).toBe(false);
    expect(buildTypePayload({ name: "First aid", validityMonths: "0", offsets: "", requiresEvidence: false }).ok).toBe(false);
    expect(buildTypePayload({ name: "First aid", validityMonths: "", offsets: "30, x", requiresEvidence: false }).ok).toBe(false);
    expect(buildTypePayload({ name: "First aid", validityMonths: "", offsets: "14, 3", requiresEvidence: true })).toMatchObject({
      ok: true,
      payload: { reminderOffsetsDays: [14, 3], requiresEvidence: true },
    });
  });
});
