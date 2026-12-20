import {
  buildDraftPayload,
  emptyDraftForm,
  formFromVersion,
  isHttpsUrl,
  type DraftForm,
  type TrainingVersion,
} from "./training";

const base = (over: Partial<DraftForm> = {}): DraftForm => ({
  ...emptyDraftForm(),
  title: "Fire safety",
  ...over,
});

describe("training draft payload", () => {
  it("requires a title and bounds the duration", () => {
    expect(buildDraftPayload(base({ title: "  " }))).toEqual({
      ok: false,
      message: "Enter a course title.",
    });
    for (const bad of ["0", "1.5", "10081", "abc"]) {
      expect(buildDraftPayload(base({ durationMinutes: bad })).ok).toBe(false);
    }
    const ok = buildDraftPayload(base({ durationMinutes: "45" }));
    expect(ok.ok && ok.payload.durationMinutes).toBe(45);
  });

  it("accepts only plain https links for link items and a document for document items", () => {
    expect(isHttpsUrl("https://example.com/a")).toBe(true);
    expect(isHttpsUrl("http://example.com")).toBe(false);
    expect(isHttpsUrl("https://u:p@example.com")).toBe(false);
    expect(isHttpsUrl("javascript:alert(1)")).toBe(false);
    const link = buildDraftPayload(
      base({ content: [{ kind: "VIDEO_LINK", title: "v", documentId: "", url: "http://x.test" }] }),
    );
    expect(link).toEqual({ ok: false, message: "Content item 1 needs a plain https address." });
    const doc = buildDraftPayload(
      base({ content: [{ kind: "DOCUMENT", title: "d", documentId: "", url: "" }] }),
    );
    expect(doc).toEqual({ ok: false, message: "Content item 1 needs a document." });
    const good = buildDraftPayload(
      base({
        content: [
          { kind: "DOCUMENT", title: " d ", documentId: "doc-1", url: "https://ignored.test" },
          { kind: "EXTERNAL_LINK", title: "l", documentId: "doc-2", url: " https://ok.test " },
        ],
      }),
    );
    expect(good.ok && good.payload.content).toEqual([
      { kind: "DOCUMENT", title: "d", documentId: "doc-1" },
      { kind: "EXTERNAL_LINK", title: "l", url: "https://ok.test" },
    ]);
  });

  it("rejects an untitled item, a duplicate skill and an unchosen level", () => {
    expect(
      buildDraftPayload(
        base({ content: [{ kind: "VIDEO_LINK", title: " ", documentId: "", url: "https://a.test" }] }),
      ),
    ).toEqual({ ok: false, message: "Content item 1 needs a title." });
    expect(
      buildDraftPayload(
        base({ skillOutcomes: [{ skillId: "s", targetRank: "2" }, { skillId: "s", targetRank: "3" }] }),
      ),
    ).toEqual({ ok: false, message: "A skill can be listed once." });
    expect(buildDraftPayload(base({ skillOutcomes: [{ skillId: "s", targetRank: "" }] })).ok).toBe(
      false,
    );
  });

  it("round-trips a version into a form and back", () => {
    const version: TrainingVersion = {
      id: "v",
      versionNumber: 2,
      status: "DRAFT",
      title: "T",
      summary: "S",
      durationMinutes: 30,
      publishedAt: null,
      audience: { roleKeys: ["hr"], levelIds: [], teamIds: ["t"], locationIds: [] },
      content: [
        {
          id: "c",
          position: 1,
          kind: "VIDEO_LINK",
          title: "V",
          documentId: null,
          documentName: null,
          url: "https://a.test",
        },
      ],
      skillOutcomes: [{ skillId: "s", skillName: "Sk", targetRank: 3 }],
    };
    const built = buildDraftPayload(formFromVersion(version));
    expect(built.ok && built.payload).toEqual({
      title: "T",
      summary: "S",
      durationMinutes: 30,
      audience: { roleKeys: ["hr"], levelIds: [], teamIds: ["t"], locationIds: [] },
      content: [{ kind: "VIDEO_LINK", title: "V", url: "https://a.test" }],
      skillOutcomes: [{ skillId: "s", targetRank: 3 }],
    });
  });
});
