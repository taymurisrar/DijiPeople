import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { AccessDeniedState } from "../_components/access-denied-state";
import { AcknowledgementsBoard } from "./acknowledgements-board";

export default async function PolicyAcknowledgementsPage() {
  const user = await requireSessionUser("/policy-acknowledgements");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.POLICY_ACKNOWLEDGEMENTS_READ)) {
    return <AccessDeniedState />;
  }
  const canManage = hasPermission(user.permissionKeys, PERMISSION_KEYS.POLICIES_MANAGE);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">Workspace</p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">Policy acknowledgements</h2>
      </section>
      <AcknowledgementsBoard canManage={canManage} />
    </div>
  );
}
