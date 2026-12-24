import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { QualificationsManager } from "../_components/qualifications-manager";

export default async function QualificationsPage() {
  const user = await requireSessionUser("/work/qualifications");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.CERTIFICATIONS_READ)) {
    return <AccessDeniedState />;
  }
  const canManage = hasPermission(user.permissionKeys, PERMISSION_KEYS.CERTIFICATIONS_MANAGE);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">Work</p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">Qualifications</h2>
      </section>
      <QualificationsManager canManage={canManage} />
    </div>
  );
}
