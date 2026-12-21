import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { apiRequestJson } from "@/lib/server-api";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { AssetSchedules } from "../_components/asset-schedules";
import type { MaintenanceSchedulePage } from "../_lib/asset-care";

export default async function AssetSchedulesPage() {
  const user = await requireSessionUser("/work/asset-schedules");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.WORK_ASSETS_MANAGE)) {
    return <AccessDeniedState />;
  }
  const page = await apiRequestJson<MaintenanceSchedulePage>("/work-asset-schedules?take=100");

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          Maintenance plans
        </h2>
      </section>
      <AssetSchedules  initial={page} />
    </div>
  );
}
