import {
  TILE_STATE_LABELS,
  drillHref,
  formatTileValue,
  isDashboardRole,
  scopeLabel,
  tileStateTone,
  type TileState,
} from "./dashboards";
import { aggregatePercent } from "./utilization";
import { buildItemsQuery, parseItemsSearch } from "./work-items";

describe("tile presentation", () => {
  it("never shows a missing figure as zero", () => {
    expect(formatTileValue(null, "count")).toBe("—");
    expect(formatTileValue(null, "percent")).toBe("—");
    expect(formatTileValue(0, "count")).toBe("0");
    expect(formatTileValue(75, "percent")).toBe("75%");
    expect(formatTileValue(1, "days")).toBe("1 day");
    expect(formatTileValue(3, "days")).toBe("3 days");
  });

  it("names every standing in words and gives each a distinct tone", () => {
    const states: TileState[] = ["OK", "UNAVAILABLE", "STALE", "PARTIAL"];
    expect(states.map((s) => TILE_STATE_LABELS[s])).toEqual([
      "Current",
      "Unavailable",
      "Stale",
      "Partial",
    ]);
    expect(new Set(states.map(tileStateTone)).size).toBe(4);
  });

  it("states the scope a tile covered, with the number of people", () => {
    expect(scopeLabel({ kind: "REACH", count: 1 })).toBe(
      "People in your reach: 1 person",
    );
    expect(scopeLabel({ kind: "TENANT", count: 12 })).toBe(
      "Whole organisation: 12 people",
    );
    expect(scopeLabel({ kind: "APPROVALS_IN_REACH", count: null })).toBe(
      "Approvals you can read",
    );
  });

  it("recognises only the three role views", () => {
    expect(isDashboardRole("EXECUTIVE")).toBe(true);
    expect(isDashboardRole("ADMIN")).toBe(false);
    expect(isDashboardRole(undefined)).toBe(false);
  });
});

describe("drill links", () => {
  it("carries the route and every filter of the tile", () => {
    expect(
      drillHref({ route: "/work", query: { scope: "reach", open: "true" } }),
    ).toBe("/work?scope=reach&open=true");
    expect(drillHref({ route: "/work/duties", query: {} })).toBe(
      "/work/duties",
    );
  });

  it("is read back by the work list into the same API filter", () => {
    const search = parseItemsSearch({
      scope: "reach",
      open: "true",
      createdBefore: "2026-12-01T00:00:00.000Z",
    });
    expect(search.reach).toBe(true);
    expect(buildItemsQuery({ mine: !search.reach, ...search.filter })).toBe(
      "open=true&createdBefore=2026-12-01T00%3A00%3A00.000Z&take=100",
    );
    expect(parseItemsSearch({ pastDue: "true" }).filter).toEqual({
      pastDue: true,
    });
  });

  it("drops anything it does not recognise instead of forwarding it", () => {
    const search = parseItemsSearch({
      status: "NOPE",
      createdAfter: "not a date",
      open: "yes",
      scope: "everything",
    });
    expect(search).toEqual({ reach: false, overdue: false, filter: {} });
    expect(parseItemsSearch({ status: "BLOCKED" }).filter).toEqual({
      status: "BLOCKED",
    });
  });
});

describe("aggregate utilization", () => {
  it("is recognised over capacity across the listed people", () => {
    expect(
      aggregatePercent([
        { capacityMinutes: 1000, recognisedMinutes: 500 },
        { capacityMinutes: 1000, recognisedMinutes: 1000 },
      ]),
    ).toBe(75);
  });

  it("is null, never zero, when nobody has capacity", () => {
    expect(aggregatePercent([])).toBeNull();
    expect(
      aggregatePercent([{ capacityMinutes: 0, recognisedMinutes: 600 }]),
    ).toBeNull();
  });
});
