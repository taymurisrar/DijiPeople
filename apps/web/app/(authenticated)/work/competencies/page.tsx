import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { apiRequestJson } from "@/lib/server-api";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { CompetenciesManager } from "../_components/competencies-manager";
import type { Choice } from "../_lib/competencies";
import { loadEmployeeOptions } from "../_lib/employee-options";

/** Lookups answer either a plain array or `{ items }`; anything else reads as empty. */
function choices(raw: unknown, key?: string): Choice[] {
  const inner = key && raw && typeof raw === "object" ? (raw as Record<string, unknown>)[key] : undefined;
  const list = Array.isArray(inner)
    ? inner
    : Array.isArray(raw)
      ? raw
      : raw && typeof raw === "object" && Array.isArray((raw as { items?: unknown }).items)
        ? (raw as { items: unknown[] }).items
        : [];
  return list
    .map((item) => item as { id?: unknown; name?: unknown; isArchived?: unknown })
    .filter((item): item is { id: string; name: string } =>
      typeof item.id === "string" && typeof item.name === "string" && item.isArchived !== true,
    )
    .map((item) => ({ id: item.id, name: item.name }));
}

const load = (path: string, key?: string) =>
  apiRequestJson<unknown>(path)
    .then((raw) => choices(raw, key))
    .catch((): Choice[] => []);

export default async function CompetenciesPage() {
  const user = await requireSessionUser("/work/competencies");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.COMPETENCIES_READ)) {
    return <AccessDeniedState />;
  }
  const canManage = hasPermission(user.permissionKeys, PERMISSION_KEYS.COMPETENCIES_MANAGE);
  const [levels, workProfiles, skills, people] = await Promise.all([
    canManage ? load("/employee-levels?isActive=true") : Promise.resolve([]),
    canManage ? load("/work-profiles?isActive=true") : Promise.resolve([]),
    canManage && hasPermission(user.permissionKeys, PERMISSION_KEYS.SKILLS_READ)
      ? load("/skills", "skills")
      : Promise.resolve([]),
    hasPermission(user.permissionKeys, PERMISSION_KEYS.EMPLOYEES_READ) ? loadEmployeeOptions() : Promise.resolve([]),
  ]);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">Work</p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">Competencies</h2>
      </section>
      <CompetenciesManager
        canManage={canManage}
        levels={levels}
        people={people}
        skills={skills}
        workProfiles={workProfiles}
      />
    </div>
  );
}
