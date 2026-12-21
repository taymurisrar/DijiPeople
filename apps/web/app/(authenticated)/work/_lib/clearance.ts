/*
 * DP-MASTER WP-14.S4. The pure rules behind the clearance screen: labels, tones and the exact
 * request bodies the API accepts (an unknown field is a 400). Whether an item is cleared is
 * the API's reading of its source; this file only words it.
 */
import type { Built, Tone } from "./blockers";

export type ClearanceKind = "TERMINATION" | "TRANSFER";
export type ClearanceItemState = "CLEARED" | "OPEN" | "WAIVED";

export const CLEARANCE_KIND_LABELS: Record<ClearanceKind, string> = {
  TERMINATION: "Leaving",
  TRANSFER: "Moving",
};
export const CLEARANCE_KIND_OPTIONS = (
  Object.keys(CLEARANCE_KIND_LABELS) as ClearanceKind[]
).map((value) => ({ value, label: CLEARANCE_KIND_LABELS[value] }));

export const CLEARANCE_ITEM_LABELS: Record<ClearanceItemState, string> = {
  CLEARED: "Cleared",
  OPEN: "Still open",
  WAIVED: "Waived",
};

export function clearanceItemTone(state: ClearanceItemState): Tone {
  if (state === "CLEARED") return "good";
  return state === "WAIVED" ? "info" : "warning";
}

export type ClearanceItem = {
  id: string;
  kind: "ASSET" | "ACCESS";
  label: string;
  state: ClearanceItemState;
  waiver: { reason: string; byName: string | null; at: string } | null;
};

export type ClearanceCase = {
  id: string;
  employeeName: string | null;
  forMe: boolean;
  kind: ClearanceKind;
  effectiveOn: string;
  status: "OPEN" | "COMPLETE";
  completedAt: string | null;
  items: ClearanceItem[];
  openItems: number;
  ready: boolean;
  can: { waive: boolean; complete: boolean };
};
export type ClearancePage = { total: number; items: ClearanceCase[] };
export type PendingSeparation = {
  employeeId: string;
  name: string;
  terminationDate: string | null;
};

/** One line saying where a case stands. */
export function clearanceSummary(c: ClearanceCase): string {
  if (c.status === "COMPLETE") return "Complete";
  if (c.items.length === 0) return "Nothing to clear";
  return c.openItems === 0
    ? "Ready to finish"
    : `${c.openItems} of ${c.items.length} still open`;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function buildOpenPayload(input: {
  employeeId: string;
  kind: ClearanceKind;
  effectiveOn: string;
}): Built<{ employeeId: string; kind: ClearanceKind; effectiveOn: string }> {
  if (!input.employeeId) return { ok: false, message: "Choose the person." };
  if (!DATE.test(input.effectiveOn)) {
    return { ok: false, message: "Give the day it takes effect." };
  }
  return {
    ok: true,
    body: {
      employeeId: input.employeeId,
      kind: input.kind,
      effectiveOn: input.effectiveOn,
    },
  };
}

export function buildWaivePayload(reason: string): Built<{ reason: string }> {
  const trimmed = reason.trim();
  if (trimmed.length < 10) {
    return { ok: false, message: "Give a reason of at least 10 characters." };
  }
  if (trimmed.length > 500) {
    return { ok: false, message: "The reason is at most 500 characters." };
  }
  return { ok: true, body: { reason: trimmed } };
}
