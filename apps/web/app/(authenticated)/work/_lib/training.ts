import type { Built } from "./labor-cost";

/*
 * WP-12.S3. The training catalogue on the client. The API is the authority: a published
 * version is immutable, an employee sees only courses whose audience includes them, and a
 * file is only ever a reference to the documents module. This holds the shapes and the
 * validation that produces the request bodies.
 */

export const TRAINING_CONTENT_KINDS = ["DOCUMENT", "VIDEO_LINK", "EXTERNAL_LINK"] as const;
export type TrainingContentKind = (typeof TRAINING_CONTENT_KINDS)[number];

export const TRAINING_CONTENT_KIND_LABELS: Record<TrainingContentKind, string> = {
  DOCUMENT: "Document",
  VIDEO_LINK: "Video link",
  EXTERNAL_LINK: "External link",
};

export type TrainingContentItem = {
  id: string;
  position: number;
  kind: TrainingContentKind;
  title: string;
  documentId: string | null;
  documentName: string | null;
  url: string | null;
};

export type TrainingAudience = {
  roleKeys: string[];
  levelIds: string[];
  teamIds: string[];
  locationIds: string[];
};

export type TrainingVersion = {
  id: string;
  versionNumber: number;
  status: "DRAFT" | "PUBLISHED";
  title: string;
  summary: string | null;
  durationMinutes: number | null;
  publishedAt: string | null;
  /** Only for someone who manages training. */
  audience?: TrainingAudience;
  content: TrainingContentItem[];
  skillOutcomes: { skillId: string; skillName: string; targetRank: number }[];
};

export type TrainingCourseSummary = {
  id: string;
  key: string;
  category: string | null;
  isArchived: boolean;
  publishedVersion: { id: string; versionNumber: number; title: string } | null;
  latestVersion: {
    id: string;
    versionNumber: number;
    status: "DRAFT" | "PUBLISHED";
    title: string;
  } | null;
  versionCount: number;
};

export type TrainingCourseList = {
  courses: TrainingCourseSummary[];
  page: number;
  pageSize: number;
  total: number;
  canManage: boolean;
};

export type TrainingCourseDetail = {
  course: TrainingCourseSummary;
  versions: TrainingVersion[];
  canManage: boolean;
};

export const MAX_COURSE_TITLE = 120;
export const MAX_CONTENT_ITEMS = 50;

export type ContentForm = {
  kind: TrainingContentKind;
  title: string;
  documentId: string;
  url: string;
};

export type DraftForm = {
  title: string;
  summary: string;
  durationMinutes: string;
  roleKeys: string[];
  levelIds: string[];
  teamIds: string[];
  locationIds: string[];
  content: ContentForm[];
  skillOutcomes: { skillId: string; targetRank: string }[];
};

export type DraftPayload = {
  title: string;
  summary: string;
  durationMinutes?: number;
  audience: TrainingAudience;
  content: { kind: TrainingContentKind; title: string; documentId?: string; url?: string }[];
  skillOutcomes: { skillId: string; targetRank: number }[];
};

export function isHttpsUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.username && !u.password && value.length <= 500;
  } catch {
    return false;
  }
}

export function emptyDraftForm(): DraftForm {
  return {
    title: "",
    summary: "",
    durationMinutes: "",
    roleKeys: [],
    levelIds: [],
    teamIds: [],
    locationIds: [],
    content: [],
    skillOutcomes: [],
  };
}

export function formFromVersion(version: TrainingVersion): DraftForm {
  return {
    title: version.title,
    summary: version.summary ?? "",
    durationMinutes: version.durationMinutes ? String(version.durationMinutes) : "",
    roleKeys: version.audience?.roleKeys ?? [],
    levelIds: version.audience?.levelIds ?? [],
    teamIds: version.audience?.teamIds ?? [],
    locationIds: version.audience?.locationIds ?? [],
    content: version.content.map((c) => ({
      kind: c.kind,
      title: c.title,
      documentId: c.documentId ?? "",
      url: c.url ?? "",
    })),
    skillOutcomes: version.skillOutcomes.map((s) => ({
      skillId: s.skillId,
      targetRank: String(s.targetRank),
    })),
  };
}

export function buildDraftPayload(form: DraftForm): Built<DraftPayload> {
  const title = form.title.trim();
  if (!title) return { ok: false, message: "Enter a course title." };
  if (title.length > MAX_COURSE_TITLE) {
    return { ok: false, message: `The title is longer than ${MAX_COURSE_TITLE} characters.` };
  }
  let durationMinutes: number | undefined;
  if (form.durationMinutes.trim()) {
    durationMinutes = Number(form.durationMinutes);
    if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 10080) {
      return { ok: false, message: "The duration is a whole number of minutes, at least 1." };
    }
  }
  if (form.content.length > MAX_CONTENT_ITEMS) {
    return { ok: false, message: `A course holds at most ${MAX_CONTENT_ITEMS} content items.` };
  }
  const content: DraftPayload["content"] = [];
  for (const [index, item] of form.content.entries()) {
    const label = `Content item ${index + 1}`;
    if (!item.title.trim()) return { ok: false, message: `${label} needs a title.` };
    if (item.kind === "DOCUMENT") {
      if (!item.documentId) return { ok: false, message: `${label} needs a document.` };
      content.push({ kind: item.kind, title: item.title.trim(), documentId: item.documentId });
    } else {
      if (!isHttpsUrl(item.url.trim())) {
        return { ok: false, message: `${label} needs a plain https address.` };
      }
      content.push({ kind: item.kind, title: item.title.trim(), url: item.url.trim() });
    }
  }
  const skillOutcomes: DraftPayload["skillOutcomes"] = [];
  const seen = new Set<string>();
  for (const outcome of form.skillOutcomes) {
    const rank = Number(outcome.targetRank);
    if (!outcome.skillId || !Number.isInteger(rank) || rank < 1) {
      return { ok: false, message: "Choose a skill and a level for every skill outcome." };
    }
    if (seen.has(outcome.skillId)) {
      return { ok: false, message: "A skill can be listed once." };
    }
    seen.add(outcome.skillId);
    skillOutcomes.push({ skillId: outcome.skillId, targetRank: rank });
  }
  return {
    ok: true,
    payload: {
      title,
      summary: form.summary.trim(),
      ...(durationMinutes ? { durationMinutes } : {}),
      audience: {
        roleKeys: form.roleKeys,
        levelIds: form.levelIds,
        teamIds: form.teamIds,
        locationIds: form.locationIds,
      },
      content,
      skillOutcomes,
    },
  };
}
