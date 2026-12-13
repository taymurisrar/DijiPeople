import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { apiRequestJson } from "@/lib/server-api";
import { AccessDeniedState } from "../../_components/access-denied-state";
import {
  UtilizationManager,
  type TeamOption,
} from "../_components/utilization-manager";

type TeamRow = { id: string; name: string };

export default async function UtilizationPage() {
  const user = await requireSessionUser("/work/utilization");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.WORK_ITEMS_READ)) {
    return <AccessDeniedState />;
  }

  // Team names are a nicety for the filter; an account without teams access gets none.
  const teams: TeamOption[] = await apiRequestJson<
    TeamRow[] | { items?: TeamRow[] }
  >("/teams")
    .then((response) =>
      Array.isArray(response) ? response : (response.items ?? []),
    )
    .then((rows) => rows.map((team) => ({ id: team.id, name: team.name })))
    .catch((): TeamOption[] => []);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          Utilization
        </h2>
      </section>
      <UtilizationManager teams={teams} />
    </div>
  );
}
