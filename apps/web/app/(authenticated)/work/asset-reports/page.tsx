import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { apiRequestJson } from "@/lib/server-api";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { AssetReports } from "../_components/asset-reports";
import type { AssetReportPage } from "../_lib/asset-care";

export default async function AssetReportsPage() {
  const user = await requireSessionUser("/work/asset-reports");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.WORK_ASSETS_READ)) {
    return <AccessDeniedState />;
  }
  const page = await apiRequestJson<AssetReportPage>("/work-asset-reports?take=100");

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          Asset reports
        </h2>
      </section>
      <AssetReports canClose={hasPermission(user.permissionKeys, PERMISSION_KEYS.WORK_ASSETS_MANAGE)} initial={page} />
    </div>
  );
}
