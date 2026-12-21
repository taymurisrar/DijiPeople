import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { RequisitionsManager } from "./requisitions-manager";

export default async function RequisitionsPage() {
  const user = await requireSessionUser("/recruitment/requisitions");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.RECRUITMENT_REQUISITION_READ)) {
    return <AccessDeniedState />;
  }
  const canCreate = hasPermission(user.permissionKeys, PERMISSION_KEYS.RECRUITMENT_REQUISITION_CREATE);
  const canManage = hasPermission(user.permissionKeys, PERMISSION_KEYS.RECRUITMENT_REQUISITION_MANAGE);
  const canOpen = hasPermission(user.permissionKeys, PERMISSION_KEYS.RECRUITMENT_CREATE);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">Recruitment</p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">Hiring requisitions</h2>
      </section>
      <RequisitionsManager canCreate={canCreate} canManage={canManage} canOpen={canOpen} />
    </div>
  );
}
