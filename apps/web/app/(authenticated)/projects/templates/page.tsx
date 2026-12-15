import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { apiRequestJson } from "@/lib/server-api";
import type { ProjectTemplate } from "../_lib/project-lifecycle";
import { TemplatesManager } from "./_components/templates-manager";

export default async function ProjectTemplatesPage() {
  const [sessionUser, templates] = await Promise.all([
    getSessionUser(),
    apiRequestJson<{ items: ProjectTemplate[] }>(
      "/project-templates?includeInactive=true",
    ),
  ]);
  const keys = sessionUser?.permissionKeys ?? [];
  return (
    <div className="dp-theme-scope dp-projects-scope grid gap-6">
      <TemplatesManager
        canCreate={hasPermission(keys, PERMISSION_KEYS.PROJECT_LIFECYCLE_MANAGE)}
        canUpdate={hasPermission(keys, PERMISSION_KEYS.PROJECT_LIFECYCLE_MANAGE)}
        initial={templates.items}
      />
    </div>
  );
}
