import { buildAnnouncementPayload, EMPTY_FORM, formFromAnnouncement, type Announcement } from "./announcements-lib";

const good = { ...EMPTY_FORM, title: "Office closed", body: "Closed on Friday." };

describe("buildAnnouncementPayload", () => {
  it("builds an everyone notice with no schedule", () => {
    expect(buildAnnouncementPayload(good)).toEqual({
      ok: true,
      payload: {
        title: "Office closed",
        body: "Closed on Friday.",
        pinned: false,
        audiences: [{ type: "ALL" }],
        publishAt: null,
        expiresAt: null,
      },
    });
  });

  it("asks for a title, a body and an audience", () => {
    expect(buildAnnouncementPayload({ ...good, title: " " })).toMatchObject({ ok: false });
    expect(buildAnnouncementPayload({ ...good, body: "" })).toMatchObject({ ok: false });
    expect(buildAnnouncementPayload({ ...good, everyone: false })).toMatchObject({
      ok: false,
      message: "Choose who this reaches.",
    });
  });

  it("targets departments, teams and roles when it is not for everyone", () => {
    const built = buildAnnouncementPayload({
      ...good,
      everyone: false,
      departmentIds: ["d1"],
      teamIds: ["t1"],
      roleIds: ["r1"],
    });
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

  it("refuses an expiry before the publish day and spans the whole expiry day", () => {
    expect(buildAnnouncementPayload({ ...good, publishOn: "2027-02-10", expiresOn: "2027-02-09" })).toMatchObject({ ok: false });
    expect(buildAnnouncementPayload({ ...good, publishOn: "2027-02-10", expiresOn: "2027-02-10" })).toMatchObject({
      ok: true,
      payload: { publishAt: "2027-02-10T00:00:00.000Z", expiresAt: "2027-02-10T23:59:59.000Z" },
    });
  });
});

describe("formFromAnnouncement", () => {
  it("round-trips the audience and schedule days", () => {
    const a: Announcement = {
      id: "a1",
      title: "T",
      body: "B",
      status: "DRAFT",
      pinned: true,
      publishAt: "2027-02-10T00:00:00.000Z",
      expiresAt: null,
      publishedAt: null,
      revision: 1,
      authorName: null,
      audiences: [{ type: "TEAM", targetId: "t1", label: "Ops" }],
    };
    expect(formFromAnnouncement(a)).toMatchObject({ everyone: false, teamIds: ["t1"], pinned: true, publishOn: "2027-02-10", expiresOn: "" });
  });
});
