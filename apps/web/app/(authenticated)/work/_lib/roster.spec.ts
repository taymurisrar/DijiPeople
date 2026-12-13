import {
  addDays,
  buildCoverageQuery,
  buildEntryBody,
  buildOpenShiftBody,
  buildRosterQuery,
  buildSwapBody,
  cellDescription,
  cellHeadline,
  datesBetween,
  minutesLabel,
  periodFor,
  sourceLabel,
  stepAnchor,
  swapStatusLabel,
  weekStart,
  type RosterDay,
} from "./roster";

const day = (over: Partial<RosterDay> = {}): RosterDay => ({
  date: "2026-11-02",
  working: true,
  minutes: 480,
  source: "SCHEDULE",
  rosteredOff: false,
  shiftId: "s1",
  shiftCode: "DAY",
  shiftName: "Day",
  startTime: "09:00",
  endTime: "17:00",
  timezone: "UTC",
  overlay: null,
  conflicts: [],
  ...over,
});

describe("periods", () => {
  it("starts a week on Monday, including from a Sunday", () => {
    expect(weekStart("2026-11-04")).toBe("2026-11-02");
    expect(weekStart("2026-11-08")).toBe("2026-11-02");
    expect(weekStart("2026-11-02")).toBe("2026-11-02");
  });

  it("gives a calendar month from its first to its last day", () => {
    expect(periodFor("2026-11-15", "month")).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(periodFor("2028-02-10", "month")).toEqual({
      from: "2028-02-01",
      to: "2028-02-29",
    });
    expect(periodFor("2026-11-15", "week")).toEqual({
      from: "2026-11-09",
      to: "2026-11-15",
    });
  });

  it("steps by a week or a month and stays inside the 62 day API limit", () => {
    expect(stepAnchor("2026-11-15", "week", 1)).toBe("2026-11-22");
    expect(stepAnchor("2026-12-31", "month", 1)).toBe("2027-01-01");
    expect(stepAnchor("2026-01-31", "month", -1)).toBe("2025-12-01");
    const month = periodFor("2026-12-10", "month");
    expect(datesBetween(month.from, month.to).length).toBeLessThanOrEqual(62);
  });

  it("moves across a year end", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("cells", () => {
  it("reads a shift as its code and length, and an off day as Off", () => {
    expect(cellHeadline(day())).toBe("DAY 8h");
    expect(cellHeadline(day({ minutes: 450 }))).toBe("DAY 7h 30m");
    expect(cellHeadline(day({ working: false, rosteredOff: true }))).toBe("Off");
    expect(cellHeadline(day({ working: false }))).toBe("");
  });

  it("names where a day came from, and nothing for the plain pattern", () => {
    expect(sourceLabel("SCHEDULE")).toBeNull();
    expect(sourceLabel("SWAP")).toBe("Swap");
    expect(sourceLabel("OPEN_SHIFT")).toBe("Open shift");
    expect(sourceLabel("MANUAL")).toBe("Manual");
  });

  it("describes overlay and conflicts in words, never colour alone", () => {
    const text = cellDescription(
      "Ana Test",
      day({
        source: "SWAP",
        overlay: "LEAVE",
        conflicts: ["LEAVE_ON_SHIFT", "OVERLAP_NEXT"],
      }),
    );
    expect(text).toContain("Swap");
    expect(text).toContain("Leave");
    expect(text).toContain("Shift on leave");
    expect(text).toContain("Overlaps next day");
  });

  it("formats minutes", () => {
    expect(minutesLabel(0)).toBe("0h");
    expect(minutesLabel(45)).toBe("45m");
    expect(minutesLabel(240)).toBe("4h");
  });
});

describe("request bodies", () => {
  it("sends exactly one of a shift or off", () => {
    expect(
      buildEntryBody({
        employeeId: "e",
        forDate: "2026-11-02",
        choice: "s1",
        exception: false,
        reason: "",
      }),
    ).toEqual({
      ok: true,
      body: { employeeId: "e", forDate: "2026-11-02", shiftTemplateId: "s1" },
    });
    expect(
      buildEntryBody({
        employeeId: "e",
        forDate: "2026-11-02",
        choice: "OFF",
        exception: false,
        reason: "",
      }),
    ).toEqual({
      ok: true,
      body: { employeeId: "e", forDate: "2026-11-02", isOff: true },
    });
  });

  it("refuses a missing choice and an exception with no reason before sending", () => {
    expect(
      buildEntryBody({
        employeeId: "e",
        forDate: "2026-11-02",
        choice: "",
        exception: false,
        reason: "",
      }).ok,
    ).toBe(false);
    const noReason = buildEntryBody({
      employeeId: "e",
      forDate: "2026-11-02",
      choice: "s1",
      exception: true,
      reason: "  ",
    });
    expect(noReason).toEqual({
      ok: false,
      message: "A governed exception needs a reason.",
    });
    const withReason = buildEntryBody({
      employeeId: "e",
      forDate: "2026-11-02",
      choice: "s1",
      exception: true,
      reason: " Covering ",
    });
    expect(withReason).toMatchObject({
      ok: true,
      body: { governedException: true, reason: "Covering" },
    });
  });

  it("builds a swap with only the fields the API takes", () => {
    const built = buildSwapBody({
      counterpartEmployeeId: "c",
      requesterDate: "2026-11-02",
      counterpartDate: "2026-11-03",
      reason: " ",
    });
    expect(built).toEqual({
      ok: true,
      body: {
        counterpartEmployeeId: "c",
        requesterDate: "2026-11-02",
        counterpartDate: "2026-11-03",
      },
    });
    expect(
      buildSwapBody({
        counterpartEmployeeId: "",
        requesterDate: "2026-11-02",
        counterpartDate: "",
        reason: "",
      }).ok,
    ).toBe(false);
  });

  it("builds an open shift with or without a team", () => {
    expect(
      buildOpenShiftBody({ forDate: "2026-11-07", shiftTemplateId: "s", teamId: "" }),
    ).toEqual({ ok: true, body: { forDate: "2026-11-07", shiftTemplateId: "s" } });
    expect(
      buildOpenShiftBody({ forDate: "2026-11-07", shiftTemplateId: "s", teamId: "t" }),
    ).toMatchObject({ body: { teamId: "t" } });
    expect(buildOpenShiftBody({ forDate: "", shiftTemplateId: "s", teamId: "" }).ok).toBe(
      false,
    );
  });

  it("builds queries without empty filters", () => {
    expect(buildRosterQuery({ from: "a", to: "b", search: " " })).toBe("from=a&to=b");
    expect(buildRosterQuery({ from: "a", to: "b", teamId: "t" })).toBe(
      "from=a&to=b&teamId=t",
    );
    expect(buildCoverageQuery({ from: "a", to: "b", minimum: 3 })).toBe(
      "from=a&to=b&minimum=3",
    );
  });

  it("names every swap status", () => {
    expect(swapStatusLabel("PENDING_COUNTERPART")).toBe("Waiting for colleague");
    expect(swapStatusLabel("APPROVED")).toBe("Approved");
  });
});
