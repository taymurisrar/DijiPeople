import {
  MAX_DISCUSSION_BODY,
  buildCreatePayload,
  canReopenQuestion,
  canResolveQuestion,
  canResolveViaAnswer,
  kindsFor,
  messageName,
  subjectQuery,
  validateBody,
} from "./discussions";

describe("discussion panel rules", () => {
  it("names the subject in the query", () => {
    expect(subjectQuery({ decisionId: "d1" })).toBe("decisionId=d1&take=200");
    expect(subjectQuery({ meetingId: "m1" })).toBe("meetingId=m1&take=200");
  });

  it("offers an answer only under a question", () => {
    expect(kindsFor(null)).toEqual(["COMMENT", "QUESTION"]);
    expect(kindsFor({ kind: "COMMENT" })).not.toContain("ANSWER");
    expect(kindsFor({ kind: "ANSWER" })).not.toContain("ANSWER");
    expect(kindsFor({ kind: "QUESTION" })).toContain("ANSWER");
  });

  it("validates and trims the body", () => {
    expect(validateBody("   ")).toBe("Write something first.");
    expect(validateBody("x".repeat(MAX_DISCUSSION_BODY + 1))).toMatch(
      /Keep it to/,
    );
    expect(validateBody("fine")).toBeNull();
    expect(
      buildCreatePayload({
        subject: { decisionId: "d1" },
        kind: "QUESTION",
        body: "  why?  ",
        parentId: "p1",
      }),
    ).toEqual({ decisionId: "d1", kind: "QUESTION", body: "why?", parentId: "p1" });
    expect(
      buildCreatePayload({
        subject: { meetingId: "m1" },
        kind: "COMMENT",
        body: "hi",
      }),
    ).toEqual({ meetingId: "m1", kind: "COMMENT", body: "hi" });
  });

  it("offers resolve and reopen to the asker or the owner only", () => {
    const open = { kind: "QUESTION" as const, resolved: false, mine: false };
    expect(canResolveQuestion(open, false)).toBe(false);
    expect(canResolveQuestion(open, true)).toBe(true);
    expect(canResolveQuestion({ ...open, mine: true }, false)).toBe(true);
    expect(canResolveQuestion({ ...open, resolved: true, mine: true }, true)).toBe(
      false,
    );
    expect(canResolveQuestion({ ...open, kind: "COMMENT" as never, mine: true }, true)).toBe(
      false,
    );
    expect(canReopenQuestion({ ...open, resolved: true }, false)).toBe(false);
    expect(canReopenQuestion({ ...open, resolved: true }, true)).toBe(true);
    expect(canReopenQuestion(open, true)).toBe(false);
  });

  it("lets an answer's author close its open question", () => {
    const answer = { kind: "ANSWER" as const, mine: true, parentId: "q" };
    expect(canResolveViaAnswer(answer, { kind: "QUESTION", resolved: false })).toBe(
      true,
    );
    expect(canResolveViaAnswer(answer, { kind: "QUESTION", resolved: true })).toBe(
      false,
    );
    expect(
      canResolveViaAnswer({ ...answer, mine: false }, { kind: "QUESTION", resolved: false }),
    ).toBe(false);
    expect(canResolveViaAnswer(answer, undefined)).toBe(false);
  });

  it("builds a short accessible name", () => {
    const name = messageName({
      kind: "QUESTION",
      authorName: "Maya",
      body: "x".repeat(100),
    });
    expect(name.startsWith("Question by Maya: ")).toBe(true);
    expect(name.endsWith("...")).toBe(true);
  });
});
