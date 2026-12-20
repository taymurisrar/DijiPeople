import Link from "next/link";
import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { apiRequestJson } from "@/lib/server-api";
import { SkillsManager } from "../_components/skills-manager";
import { loadEmployeeOptions } from "../_lib/employee-options";
import type { EmployeeSkillList } from "../_lib/skills";

export default async function SkillsPage() {
  const user = await requireSessionUser("/work/skills");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.EMPLOYEES_READ)) {
    return <AccessDeniedState />;
  }
  // employees.update is held by everyone for their own profile; whether the caller may
  // record skills for other people is decided by the API, from their reach on people.
  const mine = await apiRequestJson<EmployeeSkillList>("/employee-skills/me").catch(
    (): EmployeeSkillList => ({ skills: [] }),
  );
  const canManage =
    mine.canManage === true &&
    hasPermission(user.permissionKeys, PERMISSION_KEYS.EMPLOYEES_UPDATE);
  const people = canManage ? await loadEmployeeOptions() : [];

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          Skills
        </h2>
        {hasPermission(user.permissionKeys, PERMISSION_KEYS.SKILLS_READ) ? (
          <p className="mt-2 text-sm">
            <Link className="text-accent underline" href="/work/skills/catalogue">
              Skill catalogue
            </Link>
            {" | "}
            <Link className="text-accent underline" href="/work/skills/matrix">
              Skills matrix
            </Link>
          </p>
        ) : null}
      </section>
      <SkillsManager canManage={canManage} people={people} />
    </div>
  );
}
