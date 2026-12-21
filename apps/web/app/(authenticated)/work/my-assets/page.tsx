import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { apiRequestJson } from "@/lib/server-api";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { MyAssets } from "../_components/my-assets";
import type { AssetPage } from "../_lib/assets";

export default async function MyAssetsPage() {
  const user = await requireSessionUser("/work/my-assets");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.WORK_ASSETS_READ)) {
    return <AccessDeniedState />;
  }
  const page = await apiRequestJson<AssetPage>("/work-assets?mine=true&status=ACTIVE&take=100");

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          My assets
        </h2>
      </section>
      <MyAssets
        canAcknowledge={hasPermission(
          user.permissionKeys,
          PERMISSION_KEYS.WORK_ASSETS_ACKNOWLEDGE,
        )}
        initialItems={page.items ?? []}
      />
    </div>
  );
}
