import {
  buildCostQuery,
  buildCreateRatePayload,
  moneyLabel,
  rateWindowLabel,
  validateCostPeriod,
} from "./labor-cost";

const form = {
  employeeId: "e1",
  kind: "COST" as const,
  amount: "12.5",
  currency: "usd",
  effectiveFrom: "2026-12-01",
};

describe("labor rate form", () => {
  it("builds a payload with the currency upper-cased", () => {
    expect(buildCreateRatePayload(form)).toEqual({
      ok: true,
      payload: {
        employeeId: "e1",
        kind: "COST",
        amount: 12.5,
        currency: "USD",
        effectiveFrom: "2026-12-01",
      },
    });
  });

  it.each([
    [{ employeeId: "" }],
    [{ amount: "" }],
    [{ amount: "0" }],
    [{ amount: "-1" }],
    [{ amount: "1.23456" }],
    [{ amount: "1000001" }],
    [{ currency: "US" }],
    [{ effectiveFrom: "" }],
  ])("refuses %j before it reaches the API", (over) => {
    expect(buildCreateRatePayload({ ...form, ...over }).ok).toBe(false);
  });

  it("states a missing amount rather than zeroing it", () => {
    expect(moneyLabel(null, "USD")).toBe("Unavailable");
    expect(moneyLabel("84.00", "USD")).toBe("84.00 USD");
  });

  it("describes an open and a closed window", () => {
    expect(rateWindowLabel({ effectiveFrom: "2026-01-01", effectiveTo: null })).toBe(
      "From 2026-01-01",
    );
    expect(
      rateWindowLabel({ effectiveFrom: "2026-01-01", effectiveTo: "2026-11-30" }),
    ).toBe("2026-01-01 to 2026-11-30");
  });

  it("builds the cost period like the other work periods and bounds it to a year", () => {
    const query = new URLSearchParams(
      buildCostQuery({ from: "2026-11-30", to: "2026-12-01" }),
    );
    expect(query.get("to")).toBe("2026-12-02T00:00:00.000Z");
    expect(validateCostPeriod({ from: "2026-01-01", to: "2027-01-02" })).not.toBeNull();
    expect(validateCostPeriod({ from: "2026-01-01", to: "2026-12-31" })).toBeNull();
  });
});
