/*
 * WP-13.S7. The knowledge base on the client. The API resolves who an article reaches and which version
 * a reader sees; this holds the shapes, labels and the payload checks that give a person a reason before
 * the request is sent. Article text is plain text and is always rendered as text, never as markup.
 */
export type ArticleStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";
export type VersionState = "DRAFT" | "PUBLISHED" | "SUPERSEDED";

export const ARTICLE_STATUS_LABELS: Record<ArticleStatus, string> = {
  DRAFT: "Draft",
  PUBLISHED: "Published",
  ARCHIVED: "Archived",
};

export const VERSION_STATE_LABELS: Record<VersionState, string> = {
  DRAFT: "Draft",
  PUBLISHED: "Published",
  SUPERSEDED: "Superseded",
};

export type AudienceRow = { type: "ALL" | "DEPARTMENT" | "TEAM" | "ROLE"; targetId: string | null; label: string };

export type SearchHit = {
  id: string;
  title: string;
  summary: string | null;
  category: string | null;
  version: number;
  publishedAt: string | null;
  excerpt: string;
};

export type SearchResult = { items: SearchHit[]; term: string | null; tooShort: boolean };

export type Article = {
  id: string;
  category: string | null;
  version: number;
  title: string;
  summary: string | null;
  body: string;
  publishedAt: string | null;
};

export type ManagedVersion = {
  id: string;
  versionNo: number;
  state: VersionState;
  title: string;
  summary: string | null;
  body: string;
  publishedAt: string | null;
  createdAt: string;
};

export type ManagedArticle = {
  id: string;
  status: ArticleStatus;
  category: string | null;
  title: string;
  summary: string | null;
  publishedVersion: number | null;
  latestVersion: number;
  hasDraft: boolean;
  updatedAt: string;
  audiences: AudienceRow[];
  versions?: ManagedVersion[];
  links?: Array<{ id: string; targetType: "CATALOG_ITEM" | "REQUEST_TYPE"; targetId: string; label: string }>;
};

export type AudienceOptions = {
  departments: Array<{ id: string; name: string }>;
  teams: Array<{ id: string; name: string }>;
  roles: Array<{ id: string; name: string }>;
  catalogItems: Array<{ id: string; name: string }>;
  requestTypes: Array<{ id: string; name: string }>;
};

export type ArticleForm = {
  title: string;
  summary: string;
  body: string;
  category: string;
  everyone: boolean;
  departmentIds: string[];
  teamIds: string[];
  roleIds: string[];
};

export const EMPTY_FORM: ArticleForm = {
  title: "",
  summary: "",
  body: "",
  category: "",
  everyone: true,
  departmentIds: [],
  teamIds: [],
  roleIds: [],
};

/** The form for editing: the open draft when there is one, else the version readers see. */
export function formFromArticle(a: ManagedArticle): ArticleForm {
  const rows = a.audiences;
  const ids = (type: AudienceRow["type"]) => rows.filter((r) => r.type === type && r.targetId).map((r) => r.targetId as string);
  const head =
    a.versions?.find((v) => v.state === "DRAFT") ?? a.versions?.find((v) => v.versionNo === a.publishedVersion) ?? a.versions?.[0];
  return {
    title: head?.title ?? a.title,
    summary: head?.summary ?? a.summary ?? "",
    body: head?.body ?? "",
    category: a.category ?? "",
    everyone: rows.some((r) => r.type === "ALL"),
    departmentIds: ids("DEPARTMENT"),
    teamIds: ids("TEAM"),
    roleIds: ids("ROLE"),
  };
}

export type PayloadResult =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; message: string };

export function buildArticlePayload(form: ArticleForm): PayloadResult {
  if (form.title.trim().length < 2) return { ok: false, message: "Give the article a title." };
  if (!form.body.trim()) return { ok: false, message: "Write the article." };
  const audiences: Array<{ type: string; targetId?: string }> = form.everyone
    ? [{ type: "ALL" }]
    : [
        ...form.departmentIds.map((id) => ({ type: "DEPARTMENT", targetId: id })),
        ...form.teamIds.map((id) => ({ type: "TEAM", targetId: id })),
        ...form.roleIds.map((id) => ({ type: "ROLE", targetId: id })),
      ];
  if (audiences.length === 0) return { ok: false, message: "Choose who can read this." };
  return {
    ok: true,
    payload: {
      title: form.title.trim(),
      summary: form.summary.trim() || undefined,
      body: form.body.trim(),
      category: form.category.trim() || undefined,
      audiences,
    },
  };
}
