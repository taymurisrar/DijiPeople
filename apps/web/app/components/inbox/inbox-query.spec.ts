import { firstValue, pickQuery } from "./inbox-query";

describe("inbox work query allow-list (WP-13.S1)", () => {
  const allowed = ["page", "pageSize", "kind", "unread"] as const;

  it("forwards only the declared parameters", () => {
    expect(
      pickQuery({ view: "work", page: "2", utm_source: "mail", kind: "approval" }, allowed),
    ).toBe("page=2&kind=approval");
  });

  it("takes the first value of a repeated parameter and drops empty ones", () => {
    expect(pickQuery({ page: ["3", "4"], kind: "" }, allowed)).toBe("page=3");
    expect(firstValue(["a", "b"])).toBe("a");
    expect(firstValue(undefined)).toBeUndefined();
  });

  it("returns an empty string when nothing is declared", () => {
    expect(pickQuery({ view: "work" }, allowed)).toBe("");
  });
});
