import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { ProjectPlanningManager } from "../_components/project-planning-manager";
import { loadProjectOptions } from "../_lib/project-options";

export default async function ProjectPlanningPage() {
  const user = await requireSessionUser("/work/planning");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.PROJECTS_READ)) {
    return <AccessDeniedState />;
  }
  const projects = await loadProjectOptions();

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          Project planning
        </h2>
      </section>
      <ProjectPlanningManager projects={projects} />
    </div>
  );
}
