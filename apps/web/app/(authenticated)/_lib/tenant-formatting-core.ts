import type { ResolvedFormattingContext } from "@/lib/formatting-context";
import type { TenantResolvedSettingsResponse } from "../settings/types";

/**
 * The tenant formatting context as the SERVER renders it, and the one place
 * that decides which stored setting wins.
 *
 * The order is the API's (`ConfigurationResolverService.resolveTimezone`):
 * the organisation timezone, then the system default, then UTC. The browser
 * provider used to try the system default first and the server pages used the
 * organisation first, so a tenant whose two settings differed saw dates in one
 * zone on the first paint and another once the resolved-context fetch landed.
 */
export function formattingContextFromSettings(
  settings: TenantResolvedSettingsResponse | null | undefined,
): ResolvedFormattingContext {
  const system = settings?.system;
  const organization = settings?.organization;

  return {
    timezone: resolveSettingsTimezone(settings),
    locale: system?.locale || "en-US",
    currency: system?.defaultCurrency || organization?.currency || "USD",
    // Organisation first, as `resolveAppContext` answers it.
    dateFormat:
      organization?.dateFormat || system?.dateFormat || "MM/dd/yyyy",
    timeFormat: system?.timeFormat || undefined,
    numberFormat: system?.locale || "en-US",
  };
}

export function resolveSettingsTimezone(
  settings: TenantResolvedSettingsResponse | null | undefined,
): string {
  return (
    settings?.organization?.timezone ||
    settings?.system?.defaultTimezone ||
    "UTC"
  );
}
