import { buildArticlePayload, EMPTY_FORM, formFromArticle, type ManagedArticle } from "./knowledge-lib";

const good = { ...EMPTY_FORM, title: "Expense claims", body: "Submit within 30 days." };

describe("buildArticlePayload", () => {
  it("builds an everyone article without empty optional fields", () => {
    expect(buildArticlePayload(good)).toEqual({
      ok: true,
      payload: {
        title: "Expense claims",
        summary: undefined,
        body: "Submit within 30 days.",
        category: undefined,
        audiences: [{ type: "ALL" }],
      },
    });
  });

  it("asks for a title, a body and an audience", () => {
    expect(buildArticlePayload({ ...good, title: " " })).toMatchObject({ ok: false });
    expect(buildArticlePayload({ ...good, body: "" })).toMatchObject({ ok: false });
    expect(buildArticlePayload({ ...good, everyone: false })).toMatchObject({
      ok: false,
      message: "Choose who can read this.",
    });
  });

  it("targets departments, teams and roles when it is not for everyone", () => {
    const built = buildArticlePayload({ ...good, everyone: false, departmentIds: ["d1"], teamIds: ["t1"], roleIds: ["r1"] });
    expect(built).toMatchObject({
      ok: true,
      payload: {
        audiences: [
          { type: "DEPARTMENT", targetId: "d1" },
          { type: "TEAM", targetId: "t1" },
          { type: "ROLE", targetId: "r1" },
        ],
      },
    });
  });
});

describe("formFromArticle", () => {
  const article: ManagedArticle = {
    id: "a1",
    status: "PUBLISHED",
    category: "Pay",
    title: "Published title",
    summary: null,
    publishedVersion: 1,
    latestVersion: 2,
    hasDraft: true,
    updatedAt: "2026-01-01T00:00:00.000Z",
    audiences: [{ type: "DEPARTMENT", targetId: "d1", label: "Finance" }],
    versions: [
      { id: "v2", versionNo: 2, state: "DRAFT", title: "Draft title", summary: null, body: "draft body", publishedAt: null, createdAt: "" },
      { id: "v1", versionNo: 1, state: "PUBLISHED", title: "Published title", summary: null, body: "live body", publishedAt: null, createdAt: "" },
    ],
  };

  it("edits the open draft when there is one", () => {
    expect(formFromArticle(article)).toMatchObject({ title: "Draft title", body: "draft body", category: "Pay", departmentIds: ["d1"], everyone: false });
  });

  it("falls back to the published version when there is no draft", () => {
    const noDraft = { ...article, hasDraft: false, versions: article.versions?.filter((v) => v.state !== "DRAFT") };
    expect(formFromArticle(noDraft)).toMatchObject({ title: "Published title", body: "live body" });
  });
});
