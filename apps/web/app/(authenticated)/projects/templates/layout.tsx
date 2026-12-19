import type { ReactNode } from "react";
import { FEATURE_KEYS } from "@/lib/security-keys";
import { ModulePlanGate } from "../../_components/module-plan-gate";

/** Templates create work, so they need Work management as well as Projects. */
export default function ProjectTemplatesLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <ModulePlanGate featureKey={FEATURE_KEYS.WORK_MANAGEMENT}>
      {children}
    </ModulePlanGate>
  );
}
