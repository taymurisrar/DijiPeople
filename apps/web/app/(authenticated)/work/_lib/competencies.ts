/*
 * WP-11.S4. The competency framework on the client. The API decides who may read or manage and
 * keeps the gap inside the caller's reach; this holds the shapes, the labels and the payload
 * checks that give a person a reason before the request is sent. A gap is an input to a
 * conversation: nothing here turns it into a score.
 */
export type GapStatus = "MET" | "BELOW" | "NOT_EVIDENCED";
export type TargetType = "EMPLOYEE_LEVEL" | "WORK_PROFILE";

export const GAP_LABELS: Record<GapStatus, string> = {
  MET: "Meets the expectation",
  BELOW: "Below the expectation",
  NOT_EVIDENCED: "Not evidenced",
};

export const TARGET_LABELS: Record<TargetType, string> = {
  EMPLOYEE_LEVEL: "Employee level",
  WORK_PROFILE: "Work profile",
};

export type LevelView = { rank: number; label: string; descriptor: string };

export type Competency = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  skillId: string | null;
  skillName: string | null;
  currentVersion: number;
  isArchived: boolean;
  levels: LevelView[];
};

export type CompetencyVersion = { version: number; isCurrent: boolean; levels: LevelView[] };

export type RoleProfile = {
  id: string;
  competencyId: string;
  competencyName: string;
  targetType: TargetType;
  targetId: string;
  targetName: string | null;
  requiredRank: number;
  isArchived: boolean;
};

export type GapRow = {
  competencyId: string;
  competencyName: string;
  source: TargetType;
  requiredRank: number;
  requiredLabel: string;
  requiredDescriptor: string;
  skillName: string | null;
  heldRank: number | null;
  heldLabel: string | null;
  verified: boolean | null;
  status: GapStatus;
  gap: number | null;
};

export type GapView = {
  employee: { id: string; name: string; isSelf: boolean };
  rows: GapRow[];
  summary: { met: number; below: number; notEvidenced: number };
};

export type Choice = { id: string; name: string };

export function describeGap(row: GapRow): string {
  if (row.status === "NOT_EVIDENCED") {
    return row.skillName ? `No ${row.skillName} on record` : "No skill linked";
  }
  const held = row.heldLabel ?? String(row.heldRank);
  return row.status === "BELOW" ? `${held}, ${row.gap} below` : held;
}

export type LevelForm = { label: string; descriptor: string };

export const MIN_LEVELS = 2;
export const MAX_LEVELS = 10;

export function blankLevels(count = 4): LevelForm[] {
  return Array.from({ length: count }, () => ({ label: "", descriptor: "" }));
}

export function formFromLevels(levels: readonly LevelView[]): LevelForm[] {
  return levels.map((l) => ({ label: l.label, descriptor: l.descriptor }));
}

export function buildLevels(levels: readonly LevelForm[]) {
  if (levels.length < MIN_LEVELS || levels.length > MAX_LEVELS) {
    return { ok: false as const, message: `Use between ${MIN_LEVELS} and ${MAX_LEVELS} levels.` };
  }
  for (const [index, level] of levels.entries()) {
    if (!level.label.trim()) return { ok: false as const, message: `Give level ${index + 1} a name.` };
    if (!level.descriptor.trim()) return { ok: false as const, message: `Describe level ${index + 1}.` };
  }
  return {
    ok: true as const,
    levels: levels.map((l, i) => ({ rank: i + 1, label: l.label.trim(), descriptor: l.descriptor.trim() })),
  };
}

export function buildCompetencyPayload(form: {
  name: string;
  description: string;
  skillId: string;
  levels: readonly LevelForm[];
}) {
  if (form.name.trim().length < 2) return { ok: false as const, message: "Give the competency a name." };
  const levels = buildLevels(form.levels);
  if (!levels.ok) return levels;
  return {
    ok: true as const,
    payload: {
      name: form.name.trim(),
      ...(form.description.trim() ? { description: form.description.trim() } : {}),
      ...(form.skillId ? { skillId: form.skillId } : {}),
      levels: levels.levels,
    },
  };
}

export function buildProfilePayload(form: {
  competencyId: string;
  targetType: string;
  targetId: string;
  requiredRank: string;
}) {
  if (!form.competencyId) return { ok: false as const, message: "Choose a competency." };
  if (form.targetType !== "EMPLOYEE_LEVEL" && form.targetType !== "WORK_PROFILE") {
    return { ok: false as const, message: "Choose what the expectation applies to." };
  }
  if (!form.targetId) return { ok: false as const, message: "Choose the level or work profile." };
  const rank = Number(form.requiredRank);
  if (!Number.isInteger(rank) || rank < 1) return { ok: false as const, message: "Choose the expected level." };
  return {
    ok: true as const,
    payload: {
      competencyId: form.competencyId,
      targetType: form.targetType as TargetType,
      targetId: form.targetId,
      requiredRank: rank,
    },
  };
}
