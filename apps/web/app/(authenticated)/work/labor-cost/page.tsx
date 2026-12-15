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
  // Rates and a project's cost are separate privileges (ADR-0033): HR reads rates,
  // the CEO and administrators read both, and a role may hold only project cost.
  const canReadRates = hasPermission(
    user.permissionKeys,
    PERMISSION_KEYS.LABOR_RATES_READ,
  );
  const canReadCost = hasPermission(
    user.permissionKeys,
    PERMISSION_KEYS.PROJECT_COSTS_READ,
  );
  if (!canReadRates && !canReadCost) {
    return <AccessDeniedState />;
  }

  const [rates, people, projects] = await Promise.all([
    canReadRates
      ? apiRequestJson<LaborRateList>("/labor-rates")
      : Promise.resolve<LaborRateList>({ rates: [] }),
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
        canReadCost={canReadCost}
        canReadRates={canReadRates}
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
