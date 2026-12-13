import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { apiRequestJson } from "@/lib/server-api";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { RosterManager } from "../_components/roster-manager";
import { todayInputValue, type TeamOption } from "../_lib/duties";
import type { ShiftOption } from "../_lib/roster";

type TeamRow = { id: string; name: string };

export default async function RosterPage() {
  const user = await requireSessionUser("/work/roster");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.ROSTER_READ)) {
    return <AccessDeniedState />;
  }
  // Changing someone's day is roster.manage; overriding approved leave is its own
  // key. The API re-checks both on every call - this only decides what is offered.
  const canManage = hasPermission(
    user.permissionKeys,
    PERMISSION_KEYS.ROSTER_MANAGE,
  );
  const canException = hasPermission(
    user.permissionKeys,
    PERMISSION_KEYS.ROSTER_EXCEPTION,
  );

  const [shifts, teams] = await Promise.all([
    apiRequestJson<{ items: ShiftOption[] }>("/work-roster/shifts").catch(
      () => ({ items: [] as ShiftOption[] }),
    ),
    // Team names are a nicety for pickers; an account without teams access gets none.
    apiRequestJson<TeamRow[] | { items?: TeamRow[] }>("/teams")
      .then((response) =>
        Array.isArray(response) ? response : (response.items ?? []),
      )
      .catch((): TeamRow[] => []),
  ]);
  const teamOptions: TeamOption[] = teams.map((team) => ({
    id: team.id,
    name: team.name,
  }));

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          Roster
        </h2>
      </section>
      <RosterManager
        canException={canException}
        canManage={canManage}
        shifts={shifts.items}
        teams={teamOptions}
        today={todayInputValue()}
      />
    </div>
  );
}
