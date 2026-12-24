import {
  actionSteps,
  averageRatingLabel,
  buildActionPayload,
  buildAssignPayload,
  buildCloseIncidentPayload,
  buildFeedbackPayload,
  buildInvestigationPayload,
  buildNotePayload,
  buildPageQuery,
  buildReportPayload,
  reporterLabel,
} from "./incidents";

const valid = {
  kind: "HAZARD",
  severity: "HIGH",
  title: " Loose ladder rung ",
  description: "The third rung moves under load.",
  occurredAt: "2026-03-02T09:30",
  assetId: "",
  anonymous: false,
};

describe("buildReportPayload", () => {
  it("sends only the fields the API accepts, trimmed, with no tenant or reporter", () => {
    const built = buildReportPayload(valid);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(Object.keys(built.body).sort()).toEqual(
      ["description", "kind", "occurredAt", "severity", "title"].sort(),
    );
    expect(built.body.title).toBe("Loose ladder rung");
  });

  it("carries the asset and the anonymous flag only when chosen", () => {
    const built = buildReportPayload({ ...valid, assetId: "a-1", anonymous: true });
    expect(built.ok && built.body).toMatchObject({ assetId: "a-1", anonymous: true });
  });

  it("refuses what the API would refuse", () => {
    expect(buildReportPayload({ ...valid, kind: "" }).ok).toBe(false);
    expect(buildReportPayload({ ...valid, title: "ab" }).ok).toBe(false);
    expect(buildReportPayload({ ...valid, description: "no" }).ok).toBe(false);
    expect(buildReportPayload({ ...valid, occurredAt: "" }).ok).toBe(false);
    expect(buildReportPayload({ ...valid, occurredAt: "2099-01-01T00:00" }).ok).toBe(false);
  });
});

describe("notes and reasons", () => {
  it("requires five characters of substance", () => {
    expect(buildNotePayload("reason", "  no ", "Say why.")).toEqual({ ok: false, message: "Say why." });
    expect(buildNotePayload("note", " Interlock refitted ", "x")).toEqual({
      ok: true,
      body: { note: "Interlock refitted" },
    });
  });
});

describe("investigation and actions", () => {
  it("needs something to record, and a valid cause class", () => {
    expect(buildInvestigationPayload({ findings: "", rootCause: "", rootCauseClass: "" }).ok).toBe(false);
    expect(buildInvestigationPayload({ findings: "x", rootCause: "", rootCauseClass: "NOPE" }).ok).toBe(false);
    expect(
      buildInvestigationPayload({ findings: " Bypassed ", rootCause: "", rootCauseClass: "MANAGEMENT" }),
    ).toEqual({ ok: true, body: { findings: "Bypassed", rootCauseClass: "MANAGEMENT" } });
  });

  it("builds an action with a UTC midnight due date", () => {
    const built = buildActionPayload({
      kind: "CORRECTIVE",
      title: "Restore the interlock",
      description: "",
      ownerEmployeeId: "e-1",
      dueDate: "2026-12-24",
    });
    expect(built).toEqual({
      ok: true,
      body: {
        kind: "CORRECTIVE",
        title: "Restore the interlock",
        ownerEmployeeId: "e-1",
        dueDate: "2026-12-24T00:00:00.000Z",
      },
    });
    expect(buildActionPayload({ kind: "CORRECTIVE", title: "Restore", description: "", ownerEmployeeId: "", dueDate: "2026-12-24" }).ok).toBe(false);
  });

  it("asks for an investigator and a closure note", () => {
    expect(buildAssignPayload("")).toEqual({ ok: false, message: "Choose the investigator." });
    expect(buildCloseIncidentPayload({ closureNote: "", noActionJustification: "" }).ok).toBe(false);
    expect(buildCloseIncidentPayload({ closureNote: "Resolved.", noActionJustification: " Isolated " })).toEqual({
      ok: true,
      body: { closureNote: "Resolved.", noActionJustification: "Isolated" },
    });
  });
});

describe("feedback", () => {
  it("rates 1 to 5 and nothing else", () => {
    for (const rating of ["0", "6", "2.5", ""]) {
      expect(buildFeedbackPayload({ rating, category: "", comment: "fine", anonymous: false }).ok).toBe(false);
    }
    expect(buildFeedbackPayload({ rating: "4", category: "", comment: "Polite", anonymous: true })).toEqual({
      ok: true,
      body: { rating: 4, comment: "Polite", anonymous: true },
    });
  });

  it("shows no ratings as unavailable, not as zero", () => {
    expect(averageRatingLabel(null)).toBe("Unavailable");
    expect(averageRatingLabel(undefined)).toBe("Unavailable");
    expect(averageRatingLabel(11 / 3)).toBe("3.7");
  });
});

describe("labels and steps", () => {
  it("names the reporter only as the API disclosed them", () => {
    expect(reporterLabel({ reporter: null, isOwnReport: true, anonymous: true })).toBe("You");
    expect(reporterLabel({ reporter: null, isOwnReport: false, anonymous: true })).toBe("Anonymous");
    expect(reporterLabel({ reporter: null, isOwnReport: false, anonymous: false })).toBe("Not shown");
    expect(reporterLabel({ reporter: { employeeId: "e", name: "Ana Test" }, isOwnReport: false, anonymous: false })).toBe("Ana Test");
  });

  it("offers each step only from the status that allows it, and none without the manage right", () => {
    const manage = { canManage: true };
    expect(actionSteps({ status: "OPEN" }, manage)).toEqual(["cancel"]);
    expect(actionSteps({ status: "COMPLETED" }, manage)).toEqual(["verify", "reopen", "cancel"]);
    expect(actionSteps({ status: "VERIFIED" }, manage)).toEqual(["close", "reopen"]);
    expect(actionSteps({ status: "CLOSED" }, manage)).toEqual(["reopen"]);
    expect(actionSteps({ status: "CANCELLED" }, manage)).toEqual([]);
    expect(actionSteps({ status: "COMPLETED" }, { canManage: false })).toEqual([]);
  });

  it("builds a paged query", () => {
    expect(buildPageQuery({ status: "REPORTED", overdue: true })).toBe(
      "status=REPORTED&overdue=true&page=1&pageSize=50",
    );
  });
});
