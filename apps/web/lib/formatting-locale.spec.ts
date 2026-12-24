import {
  formatCalendarDate,
  formatFixedNumber,
} from "./formatting-context";
import { tenantToday } from "../app/components/filters/period";
import {
  formattingContextFromSettings,
  resolveSettingsTimezone,
} from "../app/(authenticated)/_lib/tenant-formatting-core";

/** WP-22.S5: tenant locale reaches calendar dates, numbers and "today". */
describe("formatCalendarDate", () => {
  it("words a day key in the tenant locale, never moving the day", () => {
    expect(formatCalendarDate("2026-03-04", "short-day", { locale: "en-US" })).toBe(
      "Mar 4",
    );
    expect(formatCalendarDate("2026-03-04", "short-day", { locale: "fr-FR" })).toBe(
      "4 mars",
    );
    // A tenant zone far west of UTC must not shift a civil date.
    expect(
      formatCalendarDate("2026-03-04", "short-day", {
        locale: "en-US",
        timezone: "Pacific/Honolulu",
      }),
    ).toBe("Mar 4");
  });

  it("formats month-year and month-short", () => {
    expect(formatCalendarDate("2026-03-01", "month-year", { locale: "en-US" })).toBe(
      "March 2026",
    );
    expect(formatCalendarDate("2026-03-01", "month-short", { locale: "de-DE" })).toMatch(
      /^M(ä|a)r/,
    );
  });

  it("returns an empty string for an unparseable value", () => {
    expect(formatCalendarDate("nope", "short-day")).toBe("");
    expect(formatCalendarDate(null, "short-day")).toBe("");
  });
});

describe("formatFixedNumber", () => {
  it("applies the tenant number format with fixed fraction digits", () => {
    expect(formatFixedNumber(1234.5, 2, { numberFormat: "en-US" })).toBe("1,234.50");
    expect(formatFixedNumber(1234.5, 2, { numberFormat: "de-DE" })).toBe("1.234,50");
    expect(formatFixedNumber("x", 2)).toBe("");
  });
});

describe("tenant today", () => {
  it("is the tenant's civil date, not the UTC date", () => {
    const instant = new Date("2026-03-04T22:30:00Z");
    expect(tenantToday({ timezone: "UTC", referenceDate: instant })).toBe("2026-03-04");
    expect(tenantToday({ timezone: "Asia/Qatar", referenceDate: instant })).toBe(
      "2026-03-05",
    );
    expect(
      tenantToday({ timezone: "Pacific/Honolulu", referenceDate: instant }),
    ).toBe("2026-03-04");
  });
});

describe("settings timezone precedence", () => {
  const settings = (org: string, sys: string) =>
    ({
      organization: { timezone: org, currency: "QAR", dateFormat: "dd/MM/yyyy" },
      system: {
        defaultTimezone: sys,
        locale: "en-GB",
        dateFormat: "dd/MM/yyyy",
        timeFormat: "24h",
        defaultCurrency: "QAR",
      },
    }) as never;

  it("prefers the organisation zone, as the API resolver does", () => {
    expect(resolveSettingsTimezone(settings("Asia/Qatar", "UTC"))).toBe("Asia/Qatar");
  });

  it("falls back to the system default, then UTC", () => {
    expect(resolveSettingsTimezone(settings("", "Asia/Karachi"))).toBe("Asia/Karachi");
    expect(resolveSettingsTimezone(null)).toBe("UTC");
  });

  it("prefers the organisation date format, as the API resolver does", () => {
    const mixed = {
      organization: { timezone: "UTC", currency: "USD", dateFormat: "dd/MM/yyyy" },
      system: { dateFormat: "MM/dd/yyyy" },
    } as never;
    expect(formattingContextFromSettings(mixed).dateFormat).toBe("dd/MM/yyyy");
  });

  it("builds a full context", () => {
    expect(formattingContextFromSettings(settings("Asia/Qatar", "UTC"))).toMatchObject({
      timezone: "Asia/Qatar",
      locale: "en-GB",
      currency: "QAR",
      timeFormat: "24h",
    });
  });
});
