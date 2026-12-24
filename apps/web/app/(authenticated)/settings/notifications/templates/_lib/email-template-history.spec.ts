import {
  authorLabel,
  canRestoreRevision,
  mergeRevisionPages,
  relativeTime,
  revisionPills,
  usedByLabel,
} from "./email-template-history";
import type { TemplateRevisionSummary } from "./email-template-client";

const NOW = Date.parse("2026-12-15T12:00:00Z");

function revision(overrides: Partial<TemplateRevisionSummary> = {}): TemplateRevisionSummary {
  return {
    id: "r1",
    revision: 1,
    createdAt: "2026-12-15T11:59:30Z",
    createdById: "u1",
    createdByName: "Ada Lovelace",
    checksum: "abcd1234",
    equalsCurrent: false,
    pinnedByRuns: 0,
    ...overrides,
  };
}

describe("relativeTime", () => {
  it.each([
    ["2026-12-15T11:59:30Z", "Just now"],
    ["2026-12-15T11:59:00Z", "1 minute ago"],
    ["2026-12-15T11:15:00Z", "45 minutes ago"],
    ["2026-12-15T11:00:00Z", "1 hour ago"],
    ["2026-12-14T09:00:00Z", "1 day ago"],
    ["2026-12-10T12:00:00Z", "5 days ago"],
    ["2026-09-01T12:00:00Z", "2026-09-01"],
  ])("%s reads %s", (iso, expected) => {
    expect(relativeTime(iso, NOW)).toBe(expected);
  });

  it("never reads as the future and passes an unparsable value through", () => {
    expect(relativeTime("2026-12-15T13:00:00Z", NOW)).toBe("Just now");
    expect(relativeTime("not-a-date", NOW)).toBe("not-a-date");
  });
});

describe("revision labels", () => {
  it("pluralises the run count", () => {
    expect(usedByLabel(1)).toBe("Used by 1 run");
    expect(usedByLabel(3)).toBe("Used by 3 runs");
  });

  it("names the author, or System when nobody is recorded", () => {
    expect(authorLabel(revision())).toBe("Ada Lovelace");
    expect(authorLabel(revision({ createdByName: null }))).toBe("System");
  });

  it("shows Current and Used-by pills only when they are true", () => {
    expect(revisionPills(revision())).toEqual([]);
    expect(
      revisionPills(revision({ equalsCurrent: true, pinnedByRuns: 2 })).map((p) => p.label),
    ).toEqual(["Current", "Used by 2 runs"]);
  });
});

describe("canRestoreRevision", () => {
  it("is allowed only for a manager, a live template and a revision that differs from now", () => {
    expect(canRestoreRevision(revision(), { status: "ACTIVE" }, true)).toBe(true);
    expect(canRestoreRevision(revision(), { status: "DRAFT" }, true)).toBe(true);
    expect(canRestoreRevision(revision(), { status: "ACTIVE" }, false)).toBe(false);
    expect(canRestoreRevision(revision(), { status: "ARCHIVED" }, true)).toBe(false);
    expect(canRestoreRevision(revision({ equalsCurrent: true }), { status: "ACTIVE" }, true)).toBe(false);
  });
});

describe("mergeRevisionPages", () => {
  it("appends a page without repeating a revision a new save pushed across the boundary", () => {
    const merged = mergeRevisionPages(
      [revision({ id: "a" }), revision({ id: "b" })],
      [revision({ id: "b" }), revision({ id: "c" })],
    );
    expect(merged.map((item) => item.id)).toEqual(["a", "b", "c"]);
  });
});
