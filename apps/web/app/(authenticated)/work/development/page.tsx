import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { DevelopmentManager } from "../_components/development-manager";

export default async function DevelopmentPage() {
  const user = await requireSessionUser("/work/development");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.DEVELOPMENT_READ)) {
    return <AccessDeniedState />;
  }
  const canManage = hasPermission(user.permissionKeys, PERMISSION_KEYS.DEVELOPMENT_MANAGE);
  const canSubmit = hasPermission(user.permissionKeys, PERMISSION_KEYS.DEVELOPMENT_SUBMIT);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">Work</p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">Development</h2>
      </section>
      <DevelopmentManager canManage={canManage} canSubmit={canSubmit} />
    </div>
  );
}
