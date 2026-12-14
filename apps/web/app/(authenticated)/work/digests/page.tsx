import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { apiRequestJson } from "@/lib/server-api";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { DigestsManager } from "../_components/digests-manager";
import {
  buildRunsQuery,
  DIGEST_PAGE_SIZE,
  type DigestRun,
  type Page,
  type Subscription,
} from "../_lib/digests";
import { loadProjectOptions } from "../_lib/project-options";

type Named = { id: string; name: string };

async function loadNamed(path: string): Promise<Named[]> {
  const response = await apiRequestJson<Named[] | { items?: Named[] }>(
    path,
  ).catch((): Named[] => []);
  const rows = Array.isArray(response) ? response : (response.items ?? []);
  return rows.map((row) => ({ id: row.id, name: row.name }));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function DigestsPage({
  searchParams,
}: {
  searchParams?: Promise<{ run?: string }>;
}) {
  const user = await requireSessionUser("/work/digests");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.WORK_ITEMS_READ)) {
    return <AccessDeniedState />;
  }
  const params = (await searchParams) ?? {};
  const [subscriptions, runs, projects, teams, customers] = await Promise.all([
    apiRequestJson<Page<Subscription>>(
      `/work-digests/subscriptions?scope=own&take=${DIGEST_PAGE_SIZE}`,
    ),
    apiRequestJson<Page<DigestRun>>(
      `/work-digests/runs?${buildRunsQuery({ scope: "own" })}`,
    ),
    loadProjectOptions(),
    loadNamed("/teams"),
    loadNamed("/work-digests/customer-options"),
  ]);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          Digests
        </h2>
      </section>
      <DigestsManager
        canManage={hasPermission(
          user.permissionKeys,
          PERMISSION_KEYS.WORK_ITEMS_WRITE,
        )}
        customers={customers}
        initialRuns={runs}
        initialSubscriptions={subscriptions}
        openRunId={params.run && UUID.test(params.run) ? params.run : undefined}
        projects={projects}
        teams={teams}
      />
    </div>
  );
}
