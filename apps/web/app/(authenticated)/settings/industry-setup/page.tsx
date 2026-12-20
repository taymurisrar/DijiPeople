import { apiRequestJson } from "@/lib/server-api";
import { PERMISSION_KEYS } from "@/lib/security-keys";
import { SettingsShell } from "../_components/settings-shell";
import {
  hasSettingsPermission,
  requireSettingsPermissions,
} from "../_lib/require-settings-permission";
import type { IndustryCatalog } from "./_lib/industry-setup-client";
import { IndustrySetupWizard } from "./_components/industry-setup-wizard";

export default async function IndustrySetupPage() {
  const user = await requireSettingsPermissions([PERMISSION_KEYS.SETTINGS_READ]);
  const canApply = hasSettingsPermission(user, PERMISSION_KEYS.SETTINGS_UPDATE);
  const catalog = await apiRequestJson<IndustryCatalog>("/industry-wizard/catalog");

  return (
    <SettingsShell
      description="Choose your industry and work profiles, and switch on the modules your plan includes."
      eyebrow="Apps & Modules"
      title="Industry Setup"
    >
      <IndustrySetupWizard canApply={canApply} catalog={catalog} />
    </SettingsShell>
  );
}
