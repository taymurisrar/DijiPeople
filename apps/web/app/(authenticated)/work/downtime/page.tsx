import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { apiRequestJson } from "@/lib/server-api";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { DowntimeManager } from "../_components/downtime-manager";
import { buildDowntimeQuery, type DowntimePage } from "../_lib/downtime";
import { loadEmployeeOptions } from "../_lib/employee-options";

type ScheduleRow = { id: string; name: string };
type AssetRow = { id: string; key: string; name: string };

export default async function DowntimePage() {
  const user = await requireSessionUser("/work/downtime");
  const canRead = hasPermission(user.permissionKeys, PERMISSION_KEYS.WORK_DOWNTIME_READ);
  const canReport = hasPermission(user.permissionKeys, PERMISSION_KEYS.WORK_DOWNTIME_REPORT);
  if (!canRead && !canReport) {
    return <AccessDeniedState />;
  }

  // Someone who may only report sees their own reports; the team list, the summary and the
  // pickers need the read privilege and are not asked for.
  if (!canRead) {
    const mine = await apiRequestJson<DowntimePage>(
      `/work-downtime/mine?${buildDowntimeQuery({})}`,
    );
    return (
      <div className="space-y-6">
        <section>
          <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
            Work
          </p>
          <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
            Downtime
          </h2>
        </section>
        <DowntimeManager
          assets={[]}
          canManage={false}
          canReport
          initialPage={mine}
          mineOnly
          people={[]}
          schedules={[]}
        />
      </div>
    );
  }

  const [page, people, schedules, assets] = await Promise.all([
    apiRequestJson<DowntimePage>(
      `/work-downtime?${buildDowntimeQuery({ status: "ACTIVE" })}`,
    ),
    loadEmployeeOptions(),
    // Schedule names are a nicety for the picker; an account without access gets none.
    apiRequestJson<ScheduleRow[] | { items?: ScheduleRow[] }>(
      "/work-schedules?isActive=true",
    )
      .then((response) =>
        Array.isArray(response) ? response : (response.items ?? []),
      )
      .catch((): ScheduleRow[] => []),
    // The register picker is optional: an account without access just types the name.
    apiRequestJson<{ items?: AssetRow[] }>("/work-assets?status=ACTIVE&take=100")
      .then((response) => response.items ?? [])
      .catch((): AssetRow[] => []),
  ]);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          Downtime
        </h2>
      </section>
      <DowntimeManager
        assets={assets}
        canManage={hasPermission(
          user.permissionKeys,
          PERMISSION_KEYS.WORK_DOWNTIME_MANAGE,
        )}
        canReport={canReport}
        initialPage={page}
        people={people}
        schedules={schedules.map((s) => ({ id: s.id, name: s.name }))}
      />
    </div>
  );
}
