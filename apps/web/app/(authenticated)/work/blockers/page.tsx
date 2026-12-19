import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { apiRequestJson } from "@/lib/server-api";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { BlockersManager } from "../_components/blockers-manager";
import {
  BLOCKER_STATUSES,
  buildBlockersQuery,
  parseBlockerDrill,
  type BlockerPage,
  type BlockerStatus,
} from "../_lib/blockers";
import { loadEmployeeOptions } from "../_lib/employee-options";
import type { TeamOption } from "../_lib/duties";

export default async function BlockersPage({
  searchParams,
}: {
  searchParams?: Promise<{
    projectId?: string;
    status?: string;
    mine?: string;
    overdue?: string;
    ownerEmployeeId?: string;
    workOwnerEmployeeId?: string;
    cause?: string;
    raisedTo?: string;
  }>;
}) {
  const user = await requireSessionUser("/work/blockers");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.WORK_ITEMS_READ)) {
    return <AccessDeniedState />;
  }

  const params = (await searchParams) ?? {};
  const projectId = params.projectId?.trim() || undefined;
  // A dashboard tile opens this list with its own filter; the API applies the caller's reach.
  const initialFilters = {
    status: (BLOCKER_STATUSES as readonly string[]).includes(params.status ?? "")
      ? (params.status as BlockerStatus)
      : ("OPEN" as const),
    mine: params.mine === "true",
    overdue: params.overdue === "true",
    ...parseBlockerDrill(params),
  };
  const [page, people, teamRows] = await Promise.all([
    apiRequestJson<BlockerPage>(
      `/work-blockers?${buildBlockersQuery({ ...initialFilters, projectId })}`,
    ),
    loadEmployeeOptions(),
    // Team names are a nicety for the routing picker; an account without teams access gets none.
    apiRequestJson<
      Array<{ id: string; name: string }> | { items?: Array<{ id: string; name: string }> }
    >("/teams")
      .then((response) =>
        Array.isArray(response) ? response : (response.items ?? []),
      )
      .catch((): Array<{ id: string; name: string }> => []),
  ]);
  const teams: TeamOption[] = teamRows.map((team) => ({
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
          Blockers
        </h2>
      </section>
      <BlockersManager
        canWrite={hasPermission(
          user.permissionKeys,
          PERMISSION_KEYS.WORK_ITEMS_WRITE,
        )}
        initialFilters={initialFilters}
        initialPage={page}
        people={people}
        projectId={projectId}
        teams={teams}
      />
    </div>
  );
}
