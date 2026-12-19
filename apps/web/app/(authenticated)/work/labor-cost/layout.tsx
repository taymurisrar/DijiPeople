import type { ReactNode } from "react";
import { FEATURE_KEYS } from "@/lib/security-keys";
import { ModulePlanGate } from "../../_components/module-plan-gate";

/**
 * Labor rates and project cost are work-intelligence (Enterprise only, ADR-0032),
 * a tier above the work-management gate on the parent layout.
 */
export default function LaborCostLayout({ children }: { children: ReactNode }) {
  return (
    <ModulePlanGate featureKey={FEATURE_KEYS.WORK_INTELLIGENCE}>
      {children}
    </ModulePlanGate>
  );
}
