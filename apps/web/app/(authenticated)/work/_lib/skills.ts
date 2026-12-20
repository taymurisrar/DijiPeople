import type { Built } from "./labor-cost";

/*
 * ITEM-0258. The skills a person holds, on the client. The API is the authority: a
 * proficiency change makes a verified skill unverified again, nobody verifies their own
 * skill, and an employee sees only their own. This holds the shapes and the validation.
 */

export const SKILL_PROFICIENCIES = [
  "BEGINNER",
  "INTERMEDIATE",
  "ADVANCED",
  "EXPERT",
] as const;
export type SkillProficiency = (typeof SKILL_PROFICIENCIES)[number];

export const SKILL_PROFICIENCY_LABELS: Record<SkillProficiency, string> = {
  BEGINNER: "Beginner",
  INTERMEDIATE: "Intermediate",
  ADVANCED: "Advanced",
  EXPERT: "Expert",
};

export type EmployeeSkill = {
  id: string;
  employeeId: string;
  employeeName: string;
  skill: string;
  displayName: string;
  proficiency: SkillProficiency;
  verificationStatus: "UNVERIFIED" | "VERIFIED" | "REVOKED";
  /** WP-12.S1: the catalogue definition, null for a legacy free-text row. */
  skillId: string | null;
  /** The rank on the tenant scale this row counts at (derived for a legacy row). */
  proficiencyRank: number;
  proficiencyLabel: string;
  verifiedAt: string | null;
  verifiedById: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
};

export type ScaleLevel = {
  rank: number;
  label: string;
  mapsTo: SkillProficiency;
};

export type SkillDefinition = {
  id: string;
  key: string;
  name: string;
  category: string | null;
  description: string | null;
  isArchived: boolean;
  archivedAt: string | null;
  /** Only for someone who manages the catalogue. */
  heldCount?: number;
};

export type SkillCatalogue = { skills: SkillDefinition[]; canManage: boolean };
export type SkillScale = { levels: ScaleLevel[]; isDefault: boolean };
export type LegacySkills = {
  unmapped: { legacyKey: string; count: number }[];
  batches: {
    id: string;
    legacyKey: string;
    skillId: string;
    skillName: string;
    rows: number;
    createdAt: string;
  }[];
};

export type EmployeeSkillList = {
  skills: EmployeeSkill[];
  scale?: ScaleLevel[];
  /** Only on /me: whether the caller may record skills for other people. */
  canManage?: boolean;
};

export const MAX_SKILL_NAME = 60;

export type SkillForm = {
  employeeId: string;
  skillId: string;
  proficiencyRank: string;
  effectiveFrom: string;
  effectiveTo: string;
};

export function buildCreateSkillPayload(form: SkillForm): Built<{
  employeeId: string;
  skillId: string;
  proficiencyRank: number;
  effectiveFrom: string;
  effectiveTo?: string;
}> {
  if (!form.employeeId) return { ok: false, message: "Choose a person." };
  if (!form.skillId) return { ok: false, message: "Choose a skill." };
  const rank = Number(form.proficiencyRank);
  if (!Number.isInteger(rank) || rank < 1) {
    return { ok: false, message: "Choose a level." };
  }
  if (!form.effectiveFrom) {
    return { ok: false, message: "Choose the date the skill takes effect." };
  }
  if (form.effectiveTo && form.effectiveTo < form.effectiveFrom) {
    return { ok: false, message: "The end date is before the start date." };
  }
  return {
    ok: true,
    payload: {
      employeeId: form.employeeId,
      skillId: form.skillId,
      proficiencyRank: rank,
      effectiveFrom: form.effectiveFrom,
      ...(form.effectiveTo ? { effectiveTo: form.effectiveTo } : {}),
    },
  };
}

export function buildUpdateSkillPayload(input: {
  original: EmployeeSkill;
  proficiencyRank: number;
  effectiveTo: string;
}): Built<{ proficiencyRank?: number; effectiveTo?: string }> {
  const payload: { proficiencyRank?: number; effectiveTo?: string } = {};
  if (input.proficiencyRank !== input.original.proficiencyRank) {
    payload.proficiencyRank = input.proficiencyRank;
  }
  if (input.effectiveTo && input.effectiveTo !== input.original.effectiveTo) {
    if (input.effectiveTo < input.original.effectiveFrom) {
      return { ok: false, message: "The end date is before the start date." };
    }
    payload.effectiveTo = input.effectiveTo;
  }
  if (Object.keys(payload).length === 0) {
    return { ok: false, message: "Nothing has changed." };
  }
  return { ok: true, payload };
}

export const MAX_DEFINITION_NAME = 60;
export const MAX_DEFINITION_DESCRIPTION = 500;

export function buildDefinitionPayload(form: {
  name: string;
  category: string;
  description: string;
}): Built<{ name: string; category: string; description: string }> {
  const name = form.name.trim();
  if (!name) return { ok: false, message: "Name the skill." };
  if (name.length > MAX_DEFINITION_NAME) {
    return { ok: false, message: "The skill name is too long." };
  }
  if (form.description.trim().length > MAX_DEFINITION_DESCRIPTION) {
    return { ok: false, message: "The description is too long." };
  }
  return {
    ok: true,
    payload: {
      name,
      category: form.category.trim(),
      description: form.description.trim(),
    },
  };
}

/** The scale as the editor holds it: ranks follow row order, so they never have gaps. */
export function buildScalePayload(
  rows: readonly { label: string; mapsTo: SkillProficiency }[],
): Built<{ levels: ScaleLevel[] }> {
  if (rows.length < 2 || rows.length > 10) {
    return { ok: false, message: "A scale has between 2 and 10 levels." };
  }
  const seen = new Set<string>();
  for (const row of rows) {
    const label = row.label.trim().toLowerCase();
    if (!label) return { ok: false, message: "Name every level." };
    if (seen.has(label)) return { ok: false, message: "Two levels share a name." };
    seen.add(label);
  }
  const order = SKILL_PROFICIENCIES as readonly string[];
  for (let i = 1; i < rows.length; i += 1) {
    if (order.indexOf(rows[i].mapsTo) < order.indexOf(rows[i - 1].mapsTo)) {
      return {
        ok: false,
        message: "A higher level cannot map to a lower proficiency.",
      };
    }
  }
  return {
    ok: true,
    payload: {
      levels: rows.map((row, index) => ({
        rank: index + 1,
        label: row.label.trim(),
        mapsTo: row.mapsTo,
      })),
    },
  };
}
