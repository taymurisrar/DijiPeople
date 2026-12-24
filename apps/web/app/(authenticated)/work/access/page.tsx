import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { apiRequestJson } from "@/lib/server-api";
import { AccessDeniedState } from "../../_components/access-denied-state";
import { AccessRequests } from "../_components/access-requests";
import type { AccessRequestPage, AccessResourcePage } from "../_lib/access";
import { loadEmployeeOptions } from "../_lib/employee-options";

export default async function AccessRequestsPage() {
  const user = await requireSessionUser("/work/access");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.ACCESS_REQUESTS_READ)) {
    return <AccessDeniedState />;
  }
  const [page, catalogue, people] = await Promise.all([
    apiRequestJson<AccessRequestPage>("/access-requests?take=100"),
    apiRequestJson<AccessResourcePage>("/access-resources?take=100"),
    loadEmployeeOptions(),
  ]);

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          Access requests
        </h2>
      </section>
      <AccessRequests
        canRequest={hasPermission(
          user.permissionKeys,
          PERMISSION_KEYS.ACCESS_REQUESTS_REQUEST,
        )}
        catalogue={catalogue.items ?? []}
        initialPage={page}
        people={people}
      />
    </div>
  );
}
