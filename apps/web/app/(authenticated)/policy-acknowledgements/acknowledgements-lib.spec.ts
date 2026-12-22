import { buildAcknowledgePayload, buildCampaignPayload, EMPTY_CAMPAIGN_FORM, EMPTY_SIGNATURE } from "./acknowledgements-lib";

const campaign = { ...EMPTY_CAMPAIGN_FORM, title: "Code of conduct", policyId: "p1", summary: "Please read." };

describe("buildCampaignPayload", () => {
  it("builds an everyone request with no due day", () => {
    expect(buildCampaignPayload(campaign)).toEqual({
      ok: true,
      payload: { title: "Code of conduct", policyId: "p1", summary: "Please read.", audiences: [{ type: "ALL" }] },
    });
  });

  it("carries the due day and the chosen departments, teams and roles", () => {
    const built = buildCampaignPayload({ ...campaign, everyone: false, dueOn: "2026-12-31", departmentIds: ["d"], teamIds: ["t"], roleIds: ["r"] });
    expect(built).toMatchObject({
      ok: true,
      payload: {
        dueOn: "2026-12-31",
        audiences: [
          { type: "DEPARTMENT", targetId: "d" },
          { type: "TEAM", targetId: "t" },
          { type: "ROLE", targetId: "r" },
        ],
      },
    });
  });

  it("asks for a title, a policy, a summary and an audience", () => {
    expect(buildCampaignPayload({ ...campaign, title: "" })).toMatchObject({ ok: false });
    expect(buildCampaignPayload({ ...campaign, policyId: "" })).toMatchObject({ ok: false });
    expect(buildCampaignPayload({ ...campaign, summary: " " })).toMatchObject({ ok: false });
    expect(buildCampaignPayload({ ...campaign, everyone: false })).toMatchObject({ ok: false });
  });
});

describe("buildAcknowledgePayload", () => {
  const typed = { ...EMPTY_SIGNATURE, signerName: "Amy Test", accepted: true };

  it("builds a typed acknowledgement", () => {
    expect(buildAcknowledgePayload(typed)).toEqual({
      ok: true,
      payload: { method: "TYPED", signerName: "Amy Test", statementAccepted: true },
    });
  });

  it("needs the statement accepted and a name", () => {
    expect(buildAcknowledgePayload({ ...typed, accepted: false })).toMatchObject({ ok: false });
    expect(buildAcknowledgePayload({ ...typed, signerName: "A" })).toMatchObject({ ok: false });
  });

  it("needs a drawing for a drawn signature, and sends it", () => {
    expect(buildAcknowledgePayload({ ...typed, method: "DRAWN" })).toMatchObject({ ok: false });
    expect(buildAcknowledgePayload({ ...typed, method: "DRAWN", signatureImage: "data:image/png;base64,AAAA" })).toEqual({
      ok: true,
      payload: { method: "DRAWN", signerName: "Amy Test", statementAccepted: true, signatureImage: "data:image/png;base64,AAAA" },
    });
  });
});
