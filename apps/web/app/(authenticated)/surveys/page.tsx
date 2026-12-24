import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { AccessDeniedState } from "../_components/access-denied-state";
import { SurveysBoard } from "./surveys-board";

export default async function SurveysPage() {
  const user = await requireSessionUser("/surveys");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.SURVEYS_READ)) {
    return <AccessDeniedState />;
  }
  const canManage = hasPermission(user.permissionKeys, PERMISSION_KEYS.SURVEYS_MANAGE);
  const canSeeResults = hasPermission(user.permissionKeys, PERMISSION_KEYS.SURVEYS_RESULTS);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">Workspace</p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">Surveys</h2>
      </section>
      <SurveysBoard canManage={canManage} canSeeResults={canSeeResults} />
    </div>
  );
}
