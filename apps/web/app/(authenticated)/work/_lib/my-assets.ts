/*
 * DP-MASTER WP-14.S2. The pure rules behind the my-assets screen: what a holder may do with
 * an asset in each state and the exact request body the API accepts (an unknown field is a
 * 400). The API stays the authority on whether the holder really holds it.
 */
import type { Built, Tone } from "./blockers";
import type { WorkAsset } from "./assets";

export type HolderState = "UNCONFIRMED" | "CONFIRMED" | "RETURN_REQUESTED" | "NOT_HELD";

export function holderState(asset: WorkAsset): HolderState {
  const held = asset.currentAssignment;
  if (!held || !held.open) return "NOT_HELD";
  if (held.returnRequestedAt) return "RETURN_REQUESTED";
  return held.acknowledgedAt ? "CONFIRMED" : "UNCONFIRMED";
}

export const HOLDER_STATE_LABELS: Record<HolderState, string> = {
  UNCONFIRMED: "Awaiting your confirmation",
  CONFIRMED: "Received",
  RETURN_REQUESTED: "Return requested",
  NOT_HELD: "Not held",
};

export function holderStateTone(state: HolderState): Tone {
  if (state === "CONFIRMED") return "good";
  return state === "NOT_HELD" ? "muted" : "warning";
}

export const canAcknowledge = (asset: WorkAsset) => holderState(asset) === "UNCONFIRMED";
export const canRequestReturn = (asset: WorkAsset) => {
  const state = holderState(asset);
  return state === "UNCONFIRMED" || state === "CONFIRMED";
};

export function buildReturnRequestPayload(note: string): Built<{ note?: string }> {
  const trimmed = note.trim();
  if (trimmed.length > 500) {
    return { ok: false, message: "The note is at most 500 characters." };
  }
  return { ok: true, body: trimmed ? { note: trimmed } : {} };
}
