import { formatDate } from "@/lib/formatting-context";
import type { ResolvedFormattingContext } from "@/lib/formatting-context";

/**
 * A calendar date (YYYY-MM-DD) in the tenant's date format. The day is a label, not an
 * instant, so it is formatted in UTC: the tenant time zone must never move it a day.
 */
export function calendarDateLabel(
  day: string | null | undefined,
  context?: ResolvedFormattingContext | null,
): string {
  if (!day) return "";
  return formatDate(`${day}T00:00:00.000Z`, { ...context, timezone: "UTC" });
}
