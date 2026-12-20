import { calendarDateLabel } from "./calendar-date";
import {
  buildCreateRetainerPayload,
  buildUpdateRetainerPayload,
  type Retainer,
  type RetainerForm,
} from "./retainers";

const form: RetainerForm = {
  period: "MONTHLY",
  intervalMonths: "",
  anchorDate: "2026-12-01",
  allocatedHours: "40",
  allocatedValue: "",
  currency: "",
  contractReference: "",
  carryOver: "NONE",
  effectiveFrom: "2026-12-01",
  effectiveTo: "",
  commercial: false,
};

const original: Retainer = {
  id: "r1",
  projectId: "p1",
  period: "MONTHLY",
  intervalMonths: 1,
  anchorDate: "2026-12-01",
  allocatedHours: 40,
  carryOver: "NONE",
  effectiveFrom: "2026-12-01",
  effectiveTo: null,
  allocatedValue: "1000.00",
  currency: "USD",
  contractReference: "MSA-7",
};

describe("buildCreateRetainerPayload", () => {
  it("builds an hours-only payload with no commercial field", () => {
    const built = buildCreateRetainerPayload({
      ...form,
      allocatedValue: "999",
      currency: "USD",
      contractReference: "MSA-1",
    });
    expect(built).toEqual({
      ok: true,
      payload: {
        period: "MONTHLY",
        anchorDate: "2026-12-01",
        carryOver: "NONE",
        effectiveFrom: "2026-12-01",
        allocatedHours: 40,
      },
    });
  });

  it("does not count a value typed by someone who may not enter one", () => {
    expect(
      buildCreateRetainerPayload({
        ...form,
        allocatedHours: "",
        allocatedValue: "500",
        currency: "USD",
      }),
    ).toEqual({ ok: false, message: "Give the hours, the value, or both." });
  });

  it("adds value, currency and contract reference only when the caller may enter them", () => {
    const built = buildCreateRetainerPayload({
      ...form,
      commercial: true,
      allocatedValue: "2400.50",
      currency: " usd ",
      contractReference: " MSA-2026-04 ",
    });
    expect(built).toMatchObject({
      ok: true,
      payload: {
        allocatedHours: 40,
        allocatedValue: 2400.5,
        currency: "USD",
        contractReference: "MSA-2026-04",
      },
    });
  });

  it.each([
    [{ allocatedHours: "", allocatedValue: "" }, "Give the hours, the value, or both."],
    [{ allocatedHours: "0" }, "Hours must be between 0.01 and 100,000, with at most two decimals."],
    [{ allocatedHours: "1.234" }, "Hours must be between 0.01 and 100,000, with at most two decimals."],
    [{ anchorDate: "" }, "Choose the date the first period begins."],
    [{ effectiveFrom: "" }, "Choose the date the retainer takes effect."],
    [{ effectiveTo: "2026-11-30" }, "The end date is before the start date."],
    [{ period: "EVERY_N_MONTHS" as const, intervalMonths: "13" }, "Use an interval of 1 to 12 months."],
  ])("refuses %j", (change, message) => {
    expect(buildCreateRetainerPayload({ ...form, ...change })).toEqual({
      ok: false,
      message,
    });
  });

  it("needs a currency with a value", () => {
    expect(
      buildCreateRetainerPayload({
        ...form,
        commercial: true,
        allocatedValue: "100",
        currency: "US",
      }),
    ).toEqual({ ok: false, message: "Use a three-letter currency code." });
  });
});

describe("buildUpdateRetainerPayload", () => {
  const edit = {
    allocatedHours: "40",
    allocatedValue: "1000.00",
    currency: "USD",
    contractReference: "MSA-7",
    carryOver: "NONE" as const,
    effectiveTo: "",
    commercial: true,
    original,
  };

  it("sends only what changed", () => {
    expect(buildUpdateRetainerPayload({ ...edit, allocatedHours: "50" })).toEqual({
      ok: true,
      payload: { allocatedHours: 50 },
    });
  });

  it("says when nothing changed", () => {
    expect(buildUpdateRetainerPayload(edit)).toEqual({
      ok: false,
      message: "Nothing has changed.",
    });
  });

  it("never sends a commercial field the caller may not enter", () => {
    expect(
      buildUpdateRetainerPayload({
        ...edit,
        commercial: false,
        allocatedValue: "5",
        contractReference: "other",
        allocatedHours: "41",
      }),
    ).toEqual({ ok: true, payload: { allocatedHours: 41 } });
  });

  it("clears a contract reference with an empty string", () => {
    expect(buildUpdateRetainerPayload({ ...edit, contractReference: "" })).toEqual({
      ok: true,
      payload: { contractReference: "" },
    });
  });

  it("refuses an end date before the start", () => {
    expect(buildUpdateRetainerPayload({ ...edit, effectiveTo: "2026-11-01" })).toEqual({
      ok: false,
      message: "The end date is before the start date.",
    });
  });
});

describe("calendarDateLabel", () => {
  it("never moves a calendar day across the tenant time zone", () => {
    for (const timezone of ["America/Los_Angeles", "Pacific/Kiritimati", "Asia/Qatar"]) {
      expect(calendarDateLabel("2026-12-01", { timezone, locale: "en-US" })).toBe(
        "Dec 1, 2026",
      );
    }
    expect(calendarDateLabel(null)).toBe("");
  });
});
