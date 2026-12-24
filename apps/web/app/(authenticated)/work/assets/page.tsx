import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { apiRequestJson } from "@/lib/server-api";
import { AccessDeniedState } from "../../_components/access-denied-state";
import type { NamedOption } from "../_components/asset-dialogs";
import { AssetsManager } from "../_components/assets-manager";
import { buildAssetsQuery, type AssetPage } from "../_lib/assets";
import { loadEmployeeOptions } from "../_lib/employee-options";

type Row = { id: string; name: string };
type Rows = Row[] | { items?: Row[] };

const rowsOf = (response: Rows): Row[] =>
  Array.isArray(response) ? response : (response.items ?? []);

export default async function AssetsPage() {
  const user = await requireSessionUser("/work/assets");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.WORK_ASSETS_READ)) {
    return <AccessDeniedState />;
  }

  const [page, people, teams, locations] = await Promise.all([
    apiRequestJson<AssetPage>(`/work-assets?${buildAssetsQuery({ status: "ACTIVE" })}`),
    loadEmployeeOptions(),
    // Names are a nicety for the assignment picker; an account without access gets none.
    apiRequestJson<Rows>("/teams")
      .then(rowsOf)
      .catch((): Row[] => []),
    apiRequestJson<Rows>("/locations?isActive=true")
      .then(rowsOf)
      .catch((): Row[] => []),
  ]);
  const named = (rows: Row[]): NamedOption[] =>
    rows.map((row) => ({ id: row.id, name: row.name }));

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          Assets
        </h2>
      </section>
      <AssetsManager
        canAssign={hasPermission(
          user.permissionKeys,
          PERMISSION_KEYS.WORK_ASSETS_ASSIGN,
        )}
        canEditCosts={hasPermission(
          user.permissionKeys,
          PERMISSION_KEYS.WORK_ASSET_COSTS_WRITE,
        )}
        canManage={hasPermission(
          user.permissionKeys,
          PERMISSION_KEYS.WORK_ASSETS_MANAGE,
        )}
        initialPage={page}
        locations={named(locations)}
        people={people}
        teams={named(teams)}
      />
    </div>
  );
}
