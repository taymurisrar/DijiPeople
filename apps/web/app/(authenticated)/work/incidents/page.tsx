import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { apiRequestJson } from "@/lib/server-api";
import { AccessDeniedState } from "../../_components/access-denied-state";
import type { Caps } from "../_components/incident-dialogs";
import { IncidentsManager } from "../_components/incidents-manager";
import { loadEmployeeOptions } from "../_lib/employee-options";
import {
  buildPageQuery,
  type Feedback,
  type Incident,
  type IncidentAction,
  type Paged,
} from "../_lib/incidents";

type AssetRow = { id: string; name: string };
type AssetPage = { items?: AssetRow[] };

export default async function IncidentsPage() {
  const user = await requireSessionUser("/work/incidents");
  const has = (key: string) => hasPermission(user.permissionKeys, key);
  const caps: Caps = {
    report: has(PERMISSION_KEYS.WORK_INCIDENTS_REPORT),
    read: has(PERMISSION_KEYS.WORK_INCIDENTS_READ),
    investigate: has(PERMISSION_KEYS.WORK_INCIDENTS_INVESTIGATE),
    manage: has(PERMISSION_KEYS.WORK_INCIDENTS_MANAGE),
  };
  if (!caps.report && !caps.read) return <AccessDeniedState />;

  // Someone who may only report sees their own reports, their own actions and feedback;
  // the wider lists need the read privilege and are not asked for.
  const query = buildPageQuery({});
  const [incidents, actions, feedback, people, assets] = await Promise.all([
    apiRequestJson<Paged<Incident>>(
      `/work-incidents${caps.read ? "" : "/mine"}?${query}`,
    ),
    apiRequestJson<Paged<IncidentAction>>(
      `/work-incidents/actions${caps.read ? "" : "/mine"}?${query}`,
    ),
    apiRequestJson<Paged<Feedback>>(
      `/work-incidents/feedback${caps.read ? "" : "/mine"}?${query}`,
    ),
    caps.read ? loadEmployeeOptions() : Promise.resolve([]),
    // Asset names are a nicety for the picker; an account without access gets none.
    apiRequestJson<AssetPage>("/work-assets?take=100")
      .then((page) => page.items ?? [])
      .catch((): AssetRow[] => []),
  ]);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          Incidents
        </h2>
      </section>
      <IncidentsManager
        assets={assets.map((a) => ({ id: a.id, name: a.name }))}
        caps={caps}
        initialActions={actions}
        initialFeedback={feedback}
        initialIncidents={incidents}
        people={people}
      />
    </div>
  );
}
