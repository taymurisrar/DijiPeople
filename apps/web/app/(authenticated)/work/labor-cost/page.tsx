import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { apiRequestJson } from "@/lib/server-api";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { LaborCostManager } from "../_components/labor-cost-manager";
import { loadEmployeeOptions } from "../_lib/employee-options";
import type { LaborRateList } from "../_lib/labor-cost";
import { loadProjectOptions } from "../_lib/project-options";

export default async function LaborCostPage() {
  const user = await requireSessionUser("/work/labor-cost");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.LABOR_RATES_READ)) {
    return <AccessDeniedState />;
  }

  const [rates, people, projects] = await Promise.all([
    apiRequestJson<LaborRateList>("/labor-rates"),
    loadEmployeeOptions(),
    loadProjectOptions(),
  ]);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          Labor cost
        </h2>
      </section>
      <LaborCostManager
        canManage={hasPermission(
          user.permissionKeys,
          PERMISSION_KEYS.LABOR_RATES_MANAGE,
        )}
        initialRates={rates}
        people={people}
        projects={projects}
      />
    </div>
  );
}
