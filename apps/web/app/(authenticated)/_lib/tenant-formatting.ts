import { apiRequestJson } from "@/lib/server-api";
import type { ResolvedFormattingContext } from "@/lib/formatting-context";
import { tenantToday } from "@/app/components/filters/period";
import type { TenantResolvedSettingsResponse } from "../settings/types";
import { formattingContextFromSettings } from "./tenant-formatting-core";

/** Server pages: fetch the resolved settings once and build the context. */
export async function getServerFormattingContext(): Promise<ResolvedFormattingContext> {
  const settings = await apiRequestJson<TenantResolvedSettingsResponse>(
    "/tenant-settings/resolved",
  ).catch(() => null);
  return formattingContextFromSettings(settings);
}

/**
 * "Today" as a `yyyy-MM-dd` key in the tenant's zone, for server pages that
 * default a date filter. `new Date().toISOString().slice(0, 10)` is the UTC
 * date: between midnight and 03:00 in Doha it names yesterday.
 */
export async function getServerTenantToday(
  referenceDate?: Date,
): Promise<{ today: string; context: ResolvedFormattingContext }> {
  const context = await getServerFormattingContext();
  return {
    today: tenantToday({ timezone: context.timezone, referenceDate }),
    context,
  };
}
