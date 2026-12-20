import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { FEATURE_KEYS, PERMISSION_KEYS } from "@/lib/security-keys";
import { apiRequestJson } from "@/lib/server-api";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { isModuleOnPlan } from "../../_lib/module-plan-gate";
import { RetainersManager } from "../_components/retainers-manager";
import { loadProjectOptions } from "../_lib/project-options";

export default async function RetainersPage() {
  const user = await requireSessionUser("/work/retainers");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.PROJECTS_READ)) {
    return <AccessDeniedState />;
  }
  const [projects, availability] = await Promise.all([
    loadProjectOptions(),
    apiRequestJson<{ enabledKeys?: string[] }>(
      "/tenant-settings/features/availability",
    ).catch(() => null),
  ]);
  // The commercial fields need Enterprise and a financial read; the API enforces both.
  const commercial =
    hasPermission(user.permissionKeys, PERMISSION_KEYS.PROJECT_COSTS_READ) &&
    isModuleOnPlan(availability?.enabledKeys ?? null, FEATURE_KEYS.WORK_INTELLIGENCE);
  const canManage =
    hasPermission(user.permissionKeys, PERMISSION_KEYS.PROJECT_COSTS_MANAGE) &&
    hasPermission(user.permissionKeys, PERMISSION_KEYS.PROJECTS_UPDATE);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          Retainers
        </h2>
      </section>
      <RetainersManager
        canManage={canManage}
        commercial={commercial}
        projects={projects}
      />
    </div>
  );
}
