import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { KpiManager } from "../_components/kpi-manager";

export default async function KpisPage() {
  const user = await requireSessionUser("/work/kpis");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.KPI_READ)) {
    return <AccessDeniedState />;
  }
  const canManage = hasPermission(user.permissionKeys, PERMISSION_KEYS.KPI_MANAGE);
  const canManageFinancial =
    canManage && hasPermission(user.permissionKeys, PERMISSION_KEYS.PROJECT_COSTS_MANAGE);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">Work</p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">KPI definitions</h2>
      </section>
      <KpiManager canManage={canManage} canManageFinancial={canManageFinancial} />
    </div>
  );
}
