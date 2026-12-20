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
  verificationStatus: "UNVERIFIED" | "VERIFIED";
  verifiedAt: string | null;
  verifiedById: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
};

export type EmployeeSkillList = {
  skills: EmployeeSkill[];
  /** Only on /me: whether the caller may record skills for other people. */
  canManage?: boolean;
};

export const MAX_SKILL_NAME = 60;

export type SkillForm = {
  employeeId: string;
  skill: string;
  proficiency: SkillProficiency;
  effectiveFrom: string;
  effectiveTo: string;
};

export function buildCreateSkillPayload(
  form: SkillForm,
): Built<{
  employeeId: string;
  skill: string;
  proficiency: SkillProficiency;
  effectiveFrom: string;
  effectiveTo?: string;
}> {
  if (!form.employeeId) return { ok: false, message: "Choose a person." };
  const skill = form.skill.trim();
  if (!skill) return { ok: false, message: "Name the skill." };
  if (skill.length > MAX_SKILL_NAME) {
    return { ok: false, message: "The skill name is too long." };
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
      skill,
      proficiency: form.proficiency,
      effectiveFrom: form.effectiveFrom,
      ...(form.effectiveTo ? { effectiveTo: form.effectiveTo } : {}),
    },
  };
}

export function buildUpdateSkillPayload(input: {
  original: EmployeeSkill;
  proficiency: SkillProficiency;
  effectiveTo: string;
}): Built<{ proficiency?: SkillProficiency; effectiveTo?: string }> {
  const payload: { proficiency?: SkillProficiency; effectiveTo?: string } = {};
  if (input.proficiency !== input.original.proficiency) {
    payload.proficiency = input.proficiency;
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
