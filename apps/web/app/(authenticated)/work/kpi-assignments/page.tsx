import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { KpiAssignmentsManager } from "../_components/kpi-assignments-manager";

export default async function KpiAssignmentsPage() {
  const user = await requireSessionUser("/work/kpi-assignments");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.KPI_READ)) {
    return <AccessDeniedState />;
  }
  const canAssign = hasPermission(user.permissionKeys, PERMISSION_KEYS.KPI_ASSIGN);
  const canManage = hasPermission(user.permissionKeys, PERMISSION_KEYS.KPI_MANAGE);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">Work</p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">KPI assignments</h2>
      </section>
      <KpiAssignmentsManager canAssign={canAssign} canManage={canManage} />
    </div>
  );
}
