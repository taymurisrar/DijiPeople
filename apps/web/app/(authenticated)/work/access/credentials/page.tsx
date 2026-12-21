import { requireSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { apiRequestJson } from "@/lib/server-api";
import { AccessDeniedState } from "../../../_components/access-denied-state";
import { ProvisioningCredentials } from "../../_components/provisioning-credentials";
import type { ProvisioningCredentialPage } from "../../_lib/access";

export default async function ProvisioningCredentialsPage() {
  const user = await requireSessionUser("/work/access/credentials");
  if (!hasPermission(user.permissionKeys, PERMISSION_KEYS.ACCESS_REQUESTS_MANAGE)) {
    return <AccessDeniedState />;
  }
  const page = await apiRequestJson<ProvisioningCredentialPage>("/access-provisioning/credentials");

  return (
    <div className="space-y-6">
      <section>
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-accent">
          Work
        </p>
        <h2 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
          Provider credentials
        </h2>
      </section>
      <ProvisioningCredentials initialPage={page} />
    </div>
  );
}
