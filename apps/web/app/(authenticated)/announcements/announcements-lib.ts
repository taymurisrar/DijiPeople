/*
 * WP-13.S2. Announcements on the client. The API resolves who an announcement reaches and who may
 * author one; this holds the shapes, labels and the payload checks that give a person a reason
 * before the request is sent.
 */
export type AnnouncementStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";

export const ANNOUNCEMENT_STATUS_LABELS: Record<AnnouncementStatus, string> = {
  DRAFT: "Draft",
  PUBLISHED: "Published",
  ARCHIVED: "Archived",
};

export type AudienceRow = { type: "ALL" | "DEPARTMENT" | "TEAM" | "ROLE"; targetId: string | null; label: string };

export type Announcement = {
  id: string;
  title: string;
  body: string;
  status: AnnouncementStatus;
  pinned: boolean;
  publishAt: string | null;
  expiresAt: string | null;
  publishedAt: string | null;
  revision: number;
  authorName: string | null;
  read?: boolean;
  audiences?: AudienceRow[];
  readCount?: number;
};

export type AudienceOptions = {
  departments: Array<{ id: string; name: string }>;
  teams: Array<{ id: string; name: string }>;
  roles: Array<{ id: string; name: string }>;
};

export type Receipts = {
  audienceSize: number;
  readCount: number;
  rows: Array<{ name: string; readAt: string | null }>;
};

export type AnnouncementForm = {
  title: string;
  body: string;
  pinned: boolean;
  everyone: boolean;
  departmentIds: string[];
  teamIds: string[];
  roleIds: string[];
  publishOn: string;
  expiresOn: string;
};

export const EMPTY_FORM: AnnouncementForm = {
  title: "",
  body: "",
  pinned: false,
  everyone: true,
  departmentIds: [],
  teamIds: [],
  roleIds: [],
  publishOn: "",
  expiresOn: "",
};

const dayOf = (iso: string | null) => (iso ? iso.slice(0, 10) : "");

export function formFromAnnouncement(a: Announcement): AnnouncementForm {
  const rows = a.audiences ?? [];
  const ids = (type: AudienceRow["type"]) => rows.filter((r) => r.type === type && r.targetId).map((r) => r.targetId as string);
  return {
    title: a.title,
    body: a.body,
    pinned: a.pinned,
    everyone: rows.some((r) => r.type === "ALL"),
    departmentIds: ids("DEPARTMENT"),
    teamIds: ids("TEAM"),
    roleIds: ids("ROLE"),
    publishOn: dayOf(a.publishAt),
    expiresOn: dayOf(a.expiresAt),
  };
}

export type PayloadResult =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; message: string };

/** A schedule day is a calendar day: it starts at 00:00 and an expiry day ends at 23:59 UTC. */
export function buildAnnouncementPayload(form: AnnouncementForm): PayloadResult {
  if (form.title.trim().length < 2) return { ok: false, message: "Give the announcement a title." };
  if (!form.body.trim()) return { ok: false, message: "Write the announcement." };
  const audiences: Array<{ type: string; targetId?: string }> = form.everyone
    ? [{ type: "ALL" }]
    : [
        ...form.departmentIds.map((id) => ({ type: "DEPARTMENT", targetId: id })),
        ...form.teamIds.map((id) => ({ type: "TEAM", targetId: id })),
        ...form.roleIds.map((id) => ({ type: "ROLE", targetId: id })),
      ];
  if (audiences.length === 0) return { ok: false, message: "Choose who this reaches." };
  if (form.publishOn && form.expiresOn && form.expiresOn < form.publishOn) {
    return { ok: false, message: "The expiry cannot be before the publish day." };
  }
  return {
    ok: true,
    payload: {
      title: form.title.trim(),
      body: form.body.trim(),
      pinned: form.pinned,
      audiences,
      publishAt: form.publishOn ? `${form.publishOn}T00:00:00.000Z` : null,
      expiresAt: form.expiresOn ? `${form.expiresOn}T23:59:59.000Z` : null,
    },
  };
}
