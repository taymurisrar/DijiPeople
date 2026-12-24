import { PERMISSION_KEYS } from "@/lib/security-keys";
import { getSessionUser } from "@/lib/auth";
import { apiRequestJson } from "@/lib/server-api";
import { SettingsShell } from "../_components/settings-shell";
import {
  hasSettingsPermission,
  requireSettingsPermissions,
} from "../_lib/require-settings-permission";
import {
  OperationsAlertThresholds,
  type ThresholdItem,
} from "./_components/operations-alert-thresholds";

/**
 * The five thresholds behind the work operations center's alerts. The values,
 * defaults and ranges all come from the API (tenant settings `system.workOps*`);
 * this page only renders them and writes through the one audited settings update.
 */
export default async function OperationsAlertsSettingsPage() {
  await requireSettingsPermissions([PERMISSION_KEYS.SETTINGS_READ]);
  const [{ items }, user] = await Promise.all([
    apiRequestJson<{ items: ThresholdItem[] }>(
      "/tenant-settings/work-operations-thresholds",
    ),
    getSessionUser(),
  ]);
  const canWrite = hasSettingsPermission(user, PERMISSION_KEYS.SETTINGS_UPDATE);

  return (
    <SettingsShell
      description="When the work operations center raises an alert."
      eyebrow="People"
      title="Operations Alerts"
    >
      <OperationsAlertThresholds canWrite={canWrite} initialItems={items} />
    </SettingsShell>
  );
}
