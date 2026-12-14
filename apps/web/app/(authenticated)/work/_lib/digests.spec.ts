import {
  buildCreatePayload,
  buildRunsQuery,
  buildUpdatePayload,
  metricText,
  minutesToTime,
  sourceHref,
  timeToMinutes,
  validateSubscriptionInput,
  type SubscriptionInput,
} from "./digests";

const base: SubscriptionInput = {
  audience: "MANAGER",
  cadence: "DAILY",
  channel: "IN_APP",
  projectId: "",
  teamId: "",
  customerId: "",
  weekdays: ["3", "1"],
  time: "08:30",
  timezone: "Pacific/Auckland",
};

describe("digest subscription rules", () => {
  it("converts a time of day both ways", () => {
    expect(timeToMinutes("08:30")).toBe(510);
    expect(minutesToTime(510)).toBe("08:30");
    expect(timeToMinutes("24:00")).toBeNull();
    expect(timeToMinutes("8:3")).toBeNull();
  });

  it("requires what each audience needs", () => {
    expect(validateSubscriptionInput({ ...base, audience: "PROJECT" })).toBe(
      "Choose a project.",
    );
    expect(validateSubscriptionInput({ ...base, audience: "CUSTOMER" })).toBe(
      "Choose a customer.",
    );
    expect(validateSubscriptionInput({ ...base, timezone: "Mars/Olympus" })).toBe(
      "Choose a valid timezone.",
    );
    expect(validateSubscriptionInput(base)).toBeNull();
  });

  it("sends only the narrowing the audience takes, with sorted numeric weekdays", () => {
    expect(
      buildCreatePayload({ ...base, projectId: "p", teamId: "t", customerId: "c" }),
    ).toEqual({
      audience: "MANAGER",
      cadence: "DAILY",
      channel: "IN_APP",
      teamId: "t",
      sendWeekdays: [1, 3],
      sendMinutes: 510,
      timezone: "Pacific/Auckland",
    });
    expect(
      buildCreatePayload({
        ...base,
        audience: "CUSTOMER",
        customerId: "c",
        projectId: "p",
      }),
    ).toMatchObject({ customerId: "c", projectId: "p" });
  });

  it("an edit never carries the audience or narrowing", () => {
    expect(Object.keys(buildUpdatePayload(base)).sort()).toEqual([
      "cadence",
      "channel",
      "sendMinutes",
      "sendWeekdays",
      "timezone",
    ]);
  });

  it("links items to their source and gives none to an item without an id", () => {
    expect(sourceHref({ kind: "DECISION", id: "d1", label: "x" })).toBe(
      "/work/decisions?open=d1",
    );
    expect(sourceHref({ kind: "PROJECT", id: null, label: "x" })).toBeNull();
  });

  it("shows an unavailable figure as unavailable, never zero", () => {
    expect(metricText({ key: "k", label: "l", value: null })).toBe("Unavailable");
    expect(metricText({ key: "k", label: "l", value: 0, unit: "percent" })).toBe("0%");
  });

  it("builds the runs query", () => {
    expect(buildRunsQuery({ scope: "approvals", skip: 10 })).toBe(
      "scope=approvals&take=10&skip=10",
    );
  });
});
