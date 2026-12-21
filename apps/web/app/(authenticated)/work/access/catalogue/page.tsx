import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { apiRequestJson } from "@/lib/server-api";
import { AccessDeniedState } from "../../../_components/access-denied-state";
import { AccessCatalogue } from "../../_components/access-catalogue";
import type { AccessResourcePage } from "../../_lib/access";
import { loadEmployeeOptions } from "../../_lib/employee-options";

export default async function AccessCataloguePage() {
  const user = await requireSessionUser("/work/access/catalogue");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.ACCESS_REQUESTS_MANAGE)) {
    return <AccessDeniedState />;
  }
  const [page, people] = await Promise.all([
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
          Access catalogue
        </h2>
      </section>
      <AccessCatalogue initialPage={page} people={people} />
    </div>
  );
}
