import { buildOpportunityPayload, buildPlanPayload, buildReviewPayload, linkFields, stepFromItem } from "./development";

describe("development helpers", () => {
  it("names the first thing missing from a plan", () => {
    expect(buildPlanPayload({ title: "", goal: "", steps: [] })).toEqual({ ok: false, message: "Give the plan a title." });
    expect(buildPlanPayload({ title: "Grow", goal: "", steps: [{ title: "x", link: "none", targetDate: "" }] })).toEqual({
      ok: false,
      message: "Give step 1 a title.",
    });
  });

  it("builds links and dates only when chosen", () => {
    const built = buildPlanPayload({
      title: " Grow ",
      goal: "",
      steps: [
        { title: "Course", link: "course:c1", targetDate: "2027-01-02" },
        { title: "Cert", link: "type:t1", targetDate: "" },
        { title: "Read", link: "none", targetDate: "" },
      ],
    });
    expect(built).toEqual({
      ok: true,
      payload: {
        title: "Grow",
        items: [
          { title: "Course", courseId: "c1", targetDate: "2027-01-02" },
          { title: "Cert", certificationTypeId: "t1" },
          { title: "Read" },
        ],
      },
    });
    expect(linkFields("none")).toEqual({});
  });

  it("round-trips a saved step into the form", () => {
    expect(
      stepFromItem({
        id: "i",
        title: "T",
        courseId: null,
        courseTitle: null,
        certificationTypeId: "t9",
        certificationTypeName: "N",
        targetDate: null,
      }),
    ).toEqual({ title: "T", link: "type:t9", targetDate: "" });
  });

  it("requires a reason to send something back, not to approve", () => {
    expect(buildReviewPayload("REJECT", " ")).toEqual({ ok: false, message: "Say why it is being sent back." });
    expect(buildReviewPayload("APPROVE", "")).toEqual({ ok: true, payload: { decision: "APPROVE" } });
  });

  it("needs only a title to publish an opportunity", () => {
    expect(buildOpportunityPayload({ title: "", description: "", queueId: "", closesOn: "" })).toMatchObject({ ok: false });
    expect(buildOpportunityPayload({ title: "Lead", description: "", queueId: "", closesOn: "" })).toEqual({
      ok: true,
      payload: { title: "Lead" },
    });
  });
});
