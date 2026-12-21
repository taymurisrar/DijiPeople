import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { apiRequestJson } from "@/lib/server-api";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { ClearanceManager } from "../_components/clearance-manager";
import type { ClearancePage, PendingSeparation } from "../_lib/clearance";
import { loadEmployeeOptions } from "../_lib/employee-options";

export default async function ClearancePageRoute() {
  const user = await requireSessionUser("/work/clearance");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.CLEARANCE_READ)) {
    return <AccessDeniedState />;
  }
  const canManage = hasPermission(
    user.permissionKeys,
    PERMISSION_KEYS.CLEARANCE_MANAGE,
  );
  const [cases, waiting, people] = await Promise.all([
    apiRequestJson<ClearancePage>("/clearance?take=100"),
    canManage
      ? apiRequestJson<{ items: PendingSeparation[] }>("/clearance/pending")
      : Promise.resolve({ items: [] as PendingSeparation[] }),
    loadEmployeeOptions(),
  ]);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          Clearance
        </h2>
      </section>
      <ClearanceManager
        canManage={canManage}
        initialCases={cases}
        initialPending={waiting.items}
        people={people}
      />
    </div>
  );
}
