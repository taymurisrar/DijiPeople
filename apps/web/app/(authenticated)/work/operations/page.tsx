import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { OperationsCenter } from "../_components/operations-center";
import { loadEmployeeOptions } from "../_lib/employee-options";

export default async function WorkOperationsPage() {
  const user = await requireSessionUser("/work/operations");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.WORK_ITEMS_READ)) {
    return <AccessDeniedState />;
  }
  const people = await loadEmployeeOptions();

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          Operations center
        </h2>
      </section>
      <OperationsCenter people={people} selfId={null} />
    </div>
  );
}
