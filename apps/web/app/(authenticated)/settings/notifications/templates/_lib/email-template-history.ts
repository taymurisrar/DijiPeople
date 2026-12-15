import type { TemplateRevisionSummary } from "./email-template-client";

/*
 * WP-04.S3. The wording of the history list, kept out of the component so the
 * rules (what counts as "just now", how a run count reads, which revision may be
 * restored) are tested without a DOM.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function relativeTime(iso: string, now: number = Date.now()) {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return iso;
  const elapsed = Math.max(0, now - then);
  if (elapsed < MINUTE) return "Just now";
  if (elapsed < HOUR) {
    const minutes = Math.floor(elapsed / MINUTE);
    return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  }
  if (elapsed < DAY) {
    const hours = Math.floor(elapsed / HOUR);
    return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  }
  if (elapsed < 30 * DAY) {
    const days = Math.floor(elapsed / DAY);
    return `${days} ${days === 1 ? "day" : "days"} ago`;
  }
  return new Date(then).toISOString().slice(0, 10);
}

export function usedByLabel(runs: number) {
  return `Used by ${runs} ${runs === 1 ? "run" : "runs"}`;
}

export function authorLabel(revision: Pick<TemplateRevisionSummary, "createdByName">) {
  return revision.createdByName ?? "System";
}

export type RevisionPill = { label: string; tone: "good" | "info" };

export function revisionPills(
  revision: Pick<TemplateRevisionSummary, "equalsCurrent" | "pinnedByRuns">,
): RevisionPill[] {
  const pills: RevisionPill[] = [];
  if (revision.equalsCurrent) pills.push({ label: "Current", tone: "good" });
  if (revision.pinnedByRuns > 0) {
    pills.push({ label: usedByLabel(revision.pinnedByRuns), tone: "info" });
  }
  return pills;
}

/** The current revision is what the template already says; restoring it changes nothing. */
export function canRestoreRevision(
  revision: Pick<TemplateRevisionSummary, "equalsCurrent">,
  template: { status: string },
  canManage: boolean,
) {
  return canManage && template.status !== "ARCHIVED" && !revision.equalsCurrent;
}

export function mergeRevisionPages(
  existing: readonly TemplateRevisionSummary[],
  next: readonly TemplateRevisionSummary[],
) {
  const seen = new Set(existing.map((item) => item.id));
  return [...existing, ...next.filter((item) => !seen.has(item.id))];
}
