import { ConfigIntegrityGate } from "./config-integrity";

describe("ConfigIntegrityGate (WP-16.S5 config versioned, downgrade refused)", () => {
  const meta = (version: number, tenantId = "t1") => ({
    tenantId,
    version,
    issuedAt: "2026-12-01T00:00:00.000Z",
  });

  function gate() {
    const g = new ConfigIntegrityGate();
    g.beginSession("t1");
    return g;
  }

  it("accepts a first versioned config and a newer one", () => {
    const g = gate();
    expect(g.evaluate(meta(100))).toEqual({ ok: true });
    g.accept(meta(100));
    expect(g.evaluate(meta(200))).toEqual({ ok: true });
  });

  it("accepts an equal version (consent can change without a settings write)", () => {
    const g = gate();
    g.accept(meta(100));
    expect(g.evaluate(meta(100))).toEqual({ ok: true });
  });

  it("refuses an OLDER config once a newer one was accepted", () => {
    const g = gate();
    g.accept(meta(200));
    expect(g.evaluate(meta(150))).toEqual({ ok: false, reason: "downgrade" });
  });

  it("refuses another tenant's config", () => {
    expect(gate().evaluate(meta(100, "t2"))).toEqual({ ok: false, reason: "tenant-mismatch" });
  });

  it("refuses an unversioned config after a versioned one, but tolerates a legacy server before", () => {
    const g = gate();
    expect(g.evaluate(undefined)).toEqual({ ok: true });
    g.accept(meta(100));
    expect(g.evaluate(undefined)).toEqual({ ok: false, reason: "unversioned-after-versioned" });
  });

  it("refuses malformed meta", () => {
    const g = gate();
    for (const bad of [{ tenantId: 5, version: 1 }, { tenantId: "t1", version: "1" }, { tenantId: "t1", version: -1 }, { tenantId: "t1", version: NaN }]) {
      expect(g.evaluate(bad)).toEqual({ ok: false, reason: "malformed-meta" });
    }
  });

  it("a new sign-in resets the baseline (restored backup cannot strand later sessions)", () => {
    const g = gate();
    g.accept(meta(500));
    g.beginSession("t1");
    expect(g.evaluate(meta(100))).toEqual({ ok: true });
  });

  it("a failed evaluation does not move the baseline", () => {
    const g = gate();
    g.accept(meta(200));
    g.evaluate(meta(100));
    expect(g.evaluate(meta(199))).toEqual({ ok: false, reason: "downgrade" });
  });
});
