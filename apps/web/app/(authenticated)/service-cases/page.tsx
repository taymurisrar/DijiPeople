import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { AccessDeniedState } from "../_components/access-denied-state";
import { CasesBoard } from "./cases-board";

export default async function ServiceCasesPage() {
  const user = await requireSessionUser("/service-cases");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.SERVICE_CASES_READ)) {
    return <AccessDeniedState />;
  }
  const canHandle = hasPermission(user.permissionKeys, PERMISSION_KEYS.SERVICE_CASES_HANDLE);
  const canManage = hasPermission(user.permissionKeys, PERMISSION_KEYS.SERVICE_CASES_MANAGE);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">Workspace</p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">Service cases</h2>
      </section>
      <CasesBoard canHandle={canHandle} canManage={canManage} />
    </div>
  );
}
