import type { WorkAsset } from "./assets";
import {
  buildReturnRequestPayload,
  canAcknowledge,
  canRequestReturn,
  holderState,
  holderStateTone,
} from "./my-assets";

const asset = (held: Record<string, unknown> | null): WorkAsset =>
  ({
    id: "a1",
    key: "LT-1",
    name: "Laptop",
    currentAssignment: held
      ? { open: true, acknowledgedAt: null, returnRequestedAt: null, ...held }
      : null,
  }) as unknown as WorkAsset;

describe("holderState", () => {
  it("is NOT_HELD with no assignment or a closed one", () => {
    expect(holderState(asset(null))).toBe("NOT_HELD");
    expect(holderState(asset({ open: false }))).toBe("NOT_HELD");
  });
  it("is UNCONFIRMED until acknowledged, then CONFIRMED", () => {
    expect(holderState(asset({}))).toBe("UNCONFIRMED");
    expect(holderState(asset({ acknowledgedAt: "2026-12-01T00:00:00Z" }))).toBe("CONFIRMED");
  });
  it("a return request wins over confirmation", () => {
    expect(
      holderState(
        asset({ acknowledgedAt: "2026-12-01T00:00:00Z", returnRequestedAt: "2026-12-02T00:00:00Z" }),
      ),
    ).toBe("RETURN_REQUESTED");
  });
});

describe("what a holder may do", () => {
  it("confirms only an unconfirmed asset", () => {
    expect(canAcknowledge(asset({}))).toBe(true);
    expect(canAcknowledge(asset({ acknowledgedAt: "x" }))).toBe(false);
    expect(canAcknowledge(asset({ returnRequestedAt: "x" }))).toBe(false);
    expect(canAcknowledge(asset(null))).toBe(false);
  });
  it("requests a return once, not after it was requested", () => {
    expect(canRequestReturn(asset({}))).toBe(true);
    expect(canRequestReturn(asset({ acknowledgedAt: "x" }))).toBe(true);
    expect(canRequestReturn(asset({ returnRequestedAt: "x" }))).toBe(false);
    expect(canRequestReturn(asset(null))).toBe(false);
  });
  it("tones", () => {
    expect(holderStateTone("CONFIRMED")).toBe("good");
    expect(holderStateTone("UNCONFIRMED")).toBe("warning");
    expect(holderStateTone("NOT_HELD")).toBe("muted");
  });
});

describe("buildReturnRequestPayload", () => {
  it("trims, omits an empty note, and refuses more than 500 characters", () => {
    expect(buildReturnRequestPayload("  done  ")).toEqual({ ok: true, body: { note: "done" } });
    expect(buildReturnRequestPayload("   ")).toEqual({ ok: true, body: {} });
    expect(buildReturnRequestPayload("x".repeat(500)).ok).toBe(true);
    expect(buildReturnRequestPayload("x".repeat(501)).ok).toBe(false);
  });
});
