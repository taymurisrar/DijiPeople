import { EMPTY_FORM, buildBudgetPayload, buildDecisionPayload, buildRequisitionPayload } from "./requisitions-lib";

const valid = { ...EMPTY_FORM, positionTitle: " Analyst ", departmentId: "d1", neededBy: "2027-03-15", justification: "Growth in the queue" };

describe("requisition helpers", () => {
  it("names the first thing missing", () => {
    expect(buildRequisitionPayload(EMPTY_FORM)).toEqual({ ok: false, message: "Name the position." });
    expect(buildRequisitionPayload({ ...valid, headcount: "0" })).toEqual({ ok: false, message: "Headcount must be a whole number of at least 1." });
    expect(buildRequisitionPayload({ ...valid, departmentId: "" })).toEqual({ ok: false, message: "Choose the department." });
    expect(buildRequisitionPayload({ ...valid, neededBy: "" })).toEqual({ ok: false, message: "Say when the position is needed." });
    expect(buildRequisitionPayload({ ...valid, justification: "no" })).toEqual({ ok: false, message: "Give the justification." });
  });

  it("refuses a band the wrong way round and builds optional fields only when given", () => {
    expect(buildRequisitionPayload({ ...valid, budgetBandMin: "9", budgetBandMax: "5" })).toEqual({
      ok: false,
      message: "The band minimum cannot be above the maximum.",
    });
    expect(buildRequisitionPayload(valid)).toEqual({
      ok: true,
      payload: { positionTitle: "Analyst", headcount: 1, departmentId: "d1", neededBy: "2027-03-15", justification: "Growth in the queue" },
    });
  });

  it("needs a reason to send back or to go past the budget", () => {
    expect(buildDecisionPayload("REJECT", " ", false).ok).toBe(false);
    expect(buildDecisionPayload("APPROVE", "", true).ok).toBe(false);
    expect(buildDecisionPayload("APPROVE", "", false)).toEqual({ ok: true, payload: { decision: "APPROVE" } });
    expect(buildDecisionPayload("APPROVE", "Contract win", true)).toEqual({
      ok: true,
      payload: { decision: "APPROVE", note: "Contract win", approveException: true },
    });
  });

  it("checks a budget period", () => {
    expect(buildBudgetPayload({ departmentId: "d1", periodStart: "2027-06-01", periodEnd: "2027-01-01", approvedHeadcount: "3" })).toEqual({
      ok: false,
      message: "The period ends before it starts.",
    });
    expect(buildBudgetPayload({ departmentId: "d1", periodStart: "2027-01-01", periodEnd: "2027-12-31", approvedHeadcount: "3" }).ok).toBe(true);
  });
});
