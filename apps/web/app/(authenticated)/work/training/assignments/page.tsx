import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { AccessDeniedState } from "../../../_components/access-denied-state";
import { TrainingAssignmentsManager } from "../../_components/training-assignments-manager";
import { loadAssignmentOptions } from "../../_lib/training-assignment-options";

export default async function TrainingAssignmentsPage() {
  const user = await requireSessionUser("/work/training/assignments");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.TRAINING_READ)) {
    return <AccessDeniedState />;
  }
  const canAssign = hasPermission(user.permissionKeys, PERMISSION_KEYS.TRAINING_ASSIGN);
  const options = await loadAssignmentOptions(canAssign);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">Work</p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">Training assignments</h2>
      </section>
      <TrainingAssignmentsManager canAssign={canAssign} options={options} />
    </div>
  );
}
