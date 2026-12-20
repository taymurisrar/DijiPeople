import Link from "next/link";
import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { AccessDeniedState } from "../../../_components/access-denied-state";
import { SkillCatalogueManager } from "../../_components/skill-catalogue-manager";

export default async function SkillCataloguePage() {
  const user = await requireSessionUser("/work/skills/catalogue");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.SKILLS_READ)) {
    return <AccessDeniedState />;
  }
  const canManage = hasPermission(user.permissionKeys, PERMISSION_KEYS.SKILLS_MANAGE);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          Skill catalogue
        </h2>
        <p className="mt-2 text-sm">
          <Link className="text-accent underline" href="/work/skills">
            Skills by person
          </Link>
        </p>
      </section>
      <SkillCatalogueManager canManage={canManage} />
    </div>
  );
}
