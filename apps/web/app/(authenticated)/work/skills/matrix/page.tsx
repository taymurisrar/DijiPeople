import Link from "next/link";
import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { apiRequestJson } from "@/lib/server-api";
import { AccessDeniedState } from "../../../_components/access-denied-state";
import { SkillMatrixManager } from "../../_components/skill-matrix-manager";
import type { LookupChoice } from "../../_lib/skills";

type Raw = unknown;

/** Lookups answer either a plain array or `{ items }`; anything else reads as empty. */
function choices(raw: Raw): LookupChoice[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { items?: unknown }).items)
      ? (raw as { items: unknown[] }).items
      : [];
  return list
    .map((item) => item as { id?: unknown; name?: unknown })
    .filter((item): item is { id: string; name: string } =>
      typeof item.id === "string" && typeof item.name === "string",
    )
    .map((item) => ({ id: item.id, name: item.name }));
}

const load = (path: string) => apiRequestJson<Raw>(path).then(choices).catch((): LookupChoice[] => []);

export default async function SkillMatrixPage() {
  const user = await requireSessionUser("/work/skills/matrix");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.SKILLS_READ)) {
    return <AccessDeniedState />;
  }
  const canManage = hasPermission(user.permissionKeys, PERMISSION_KEYS.SKILLS_MANAGE);
  const canExport = hasPermission(user.permissionKeys, PERMISSION_KEYS.EMPLOYEES_EXPORT);
  const [levels, titles, profiles, teams] = await Promise.all([
    load("/employee-levels?isActive=true"),
    load("/designations?isActive=true"),
    canManage ? load("/work-profiles?isActive=true") : Promise.resolve([]),
    load("/teams?teamType=ORGANIZATIONAL"),
  ]);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          Skills matrix
        </h2>
        <p className="mt-2 text-sm">
          <Link className="text-accent underline" href="/work/skills">
            Skills by person
          </Link>
        </p>
      </section>
      <SkillMatrixManager
        canExport={canExport}
        canManage={canManage}
        levels={levels}
        profiles={profiles}
        teams={teams}
        titles={titles}
      />
    </div>
  );
}
