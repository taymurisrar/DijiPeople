/*
 * DP-MASTER WP-38.S3 residual. The pure rules behind the asset register: labels, the
 * exact request bodies the API accepts (an unknown field is a 400) and the query. No
 * I/O, so each rule is unit-tested directly. The API stays the authority on who may
 * keep the register and whose people an assignment may name.
 */
import type { Built, Tone } from "./blockers";
import { isoFromLocalDateTime } from "./contributions";

export const ASSET_STATUSES = ["ACTIVE", "RETIRED"] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];

/** Mirrors `ASSET_ASSIGNEE_KINDS` in the API's `dto/work-asset.dto.ts`. */
export const ASSIGNEE_KINDS = ["EMPLOYEE", "TEAM", "LOCATION"] as const;
export type AssigneeKind = (typeof ASSIGNEE_KINDS)[number];
export const ASSIGNEE_KIND_LABELS: Record<AssigneeKind, string> = {
  EMPLOYEE: "Person",
  TEAM: "Team",
  LOCATION: "Site",
};

/** Mirrors `ASSET_KINDS` in the API (WP-14.S1). */
export const ASSET_KINDS = [
  "OPERATIONAL_EQUIPMENT",
  "LAPTOP",
  "MOBILE_DEVICE",
  "PERIPHERAL",
  "VEHICLE",
  "TOOL",
  "UNIFORM_PPE",
  "ACCESS_CARD",
  "OTHER",
] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];
export const ASSET_KIND_LABELS: Record<AssetKind, string> = {
  OPERATIONAL_EQUIPMENT: "Operational equipment",
  LAPTOP: "Laptop",
  MOBILE_DEVICE: "Mobile device",
  PERIPHERAL: "Peripheral",
  VEHICLE: "Vehicle",
  TOOL: "Tool",
  UNIFORM_PPE: "Uniform or protective gear",
  ACCESS_CARD: "Access card",
  OTHER: "Other",
};

/** Mirrors `ASSET_CONDITIONS`. */
export const ASSET_CONDITIONS = ["NEW", "GOOD", "FAIR", "POOR", "DAMAGED"] as const;
export type AssetCondition = (typeof ASSET_CONDITIONS)[number];
export const ASSET_CONDITION_LABELS: Record<AssetCondition, string> = {
  NEW: "New",
  GOOD: "Good",
  FAIR: "Fair",
  POOR: "Poor",
  DAMAGED: "Damaged",
};
export type AssignmentEnd = "RETURNED" | "TRANSFERRED" | "RETIRED" | "ENDED";
export const ASSIGNMENT_END_LABELS: Record<AssignmentEnd, string> = {
  RETURNED: "Returned",
  TRANSFERRED: "Transferred",
  RETIRED: "Asset retired",
  ENDED: "Ended",
};

/** Mirrors `ASSET_MAINTENANCE_TYPES`. */
export const MAINTENANCE_TYPES = ["PREVENTIVE", "CORRECTIVE", "INSPECTION"] as const;
export type MaintenanceType = (typeof MAINTENANCE_TYPES)[number];
export const MAINTENANCE_TYPE_LABELS: Record<MaintenanceType, string> = {
  PREVENTIVE: "Preventive",
  CORRECTIVE: "Corrective",
  INSPECTION: "Inspection",
};
export type MaintenanceStatus = "PLANNED" | "COMPLETED" | "VOIDED";

export type AssetAssignment = {
  id: string;
  assetId: string;
  assigneeKind: AssigneeKind;
  assigneeId: string | null;
  assigneeName: string | null;
  assigneeHidden: boolean;
  startsAt: string;
  endsAt: string | null;
  open: boolean;
  note: string | null;
  issuedCondition: AssetCondition | null;
  returnedCondition: AssetCondition | null;
  returnNote: string | null;
  endReason: AssignmentEnd | null;
  transferFromId: string | null;
  acknowledgedAt: string | null;
  returnRequestedAt: string | null;
  returnRequestNote: string | null;
};

export type WorkAsset = {
  id: string;
  key: string;
  name: string;
  category: string | null;
  description: string | null;
  status: AssetStatus;
  locationId: string | null;
  locationName: string | null;
  ownerName: string | null;
  ownerHidden: boolean;
  retireReason: string | null;
  kind: AssetKind | null;
  serialNumber: string | null;
  condition: AssetCondition | null;
  purchaseDate: string | null;
  warrantyExpiresOn: string | null;
  /** Present only for a caller holding work-asset-costs.read. */
  purchaseCost?: string | null;
  currencyCode?: string | null;
  supplier?: string | null;
  version: number;
  currentAssignment: AssetAssignment | null;
};

export type AssetPage = { items: WorkAsset[]; total: number };

export type AssetMaintenance = {
  id: string;
  assetId: string;
  type: MaintenanceType;
  status: MaintenanceStatus;
  plannedFor: string | null;
  performedAt: string | null;
  performedByName: string | null;
  performedByHidden: boolean;
  notes: string | null;
  voidReason: string | null;
};

export function assetStatusTone(status: AssetStatus): Tone {
  return status === "ACTIVE" ? "good" : "muted";
}

export function maintenanceStatusTone(status: MaintenanceStatus): Tone {
  if (status === "COMPLETED") return "good";
  return status === "VOIDED" ? "muted" : "warning";
}

export function assigneeLabel(assignment: AssetAssignment | null): string {
  if (!assignment) return "Unassigned";
  if (assignment.assigneeHidden) return "Assigned to someone outside your reach";
  const name = assignment.assigneeName ?? "Unknown";
  return `${ASSIGNEE_KIND_LABELS[assignment.assigneeKind]}: ${name}`;
}

export function buildAssetsQuery(input: {
  status?: AssetStatus | "";
  kind?: AssetKind | "";
  skip?: number;
  take?: number;
}): string {
  const params = new URLSearchParams();
  if (input.status) params.set("status", input.status);
  if (input.kind) params.set("kind", input.kind);
  if (input.skip) params.set("skip", String(input.skip));
  params.set("take", String(input.take ?? 50));
  return params.toString();
}

export type AssetFormInput = {
  key?: string;
  name: string;
  category: string;
  locationId: string;
  kind?: string;
  serialNumber?: string;
  condition?: string;
  purchaseDate?: string;
  warrantyExpiresOn?: string;
  /** Cost fields; ignored unless the caller may record them. */
  purchaseCost?: string;
  currencyCode?: string;
  supplier?: string;
};

export type AssetBody = {
  key?: string;
  name: string;
  category?: string;
  locationId?: string;
  kind?: AssetKind;
  serialNumber?: string;
  condition?: AssetCondition;
  purchaseDate?: string;
  warrantyExpiresOn?: string;
  purchaseCost?: number;
  currencyCode?: string;
  supplier?: string;
};

/** Shared by register and edit: the exact fields the API accepts, nothing else. */
function assetBody(
  raw: AssetFormInput,
  canEditCosts: boolean,
): Built<Omit<AssetBody, "key">> {
  const input = {
    ...raw,
    kind: raw.kind ?? "",
    serialNumber: raw.serialNumber ?? "",
    condition: raw.condition ?? "",
    purchaseDate: raw.purchaseDate ?? "",
    warrantyExpiresOn: raw.warrantyExpiresOn ?? "",
    purchaseCost: raw.purchaseCost ?? "",
    currencyCode: raw.currencyCode ?? "",
    supplier: raw.supplier ?? "",
  };
  const name = input.name.trim();
  if (name.length < 2) return { ok: false, message: "Name the asset." };
  if (input.kind && !(ASSET_KINDS as readonly string[]).includes(input.kind)) {
    return { ok: false, message: "Choose what kind of asset it is." };
  }
  if (
    input.condition &&
    !(ASSET_CONDITIONS as readonly string[]).includes(input.condition)
  ) {
    return { ok: false, message: "Choose its condition." };
  }
  const serial = input.serialNumber.trim();
  if (serial && serial.length < 2) {
    return { ok: false, message: "A serial number is at least 2 characters." };
  }
  const body: Omit<AssetBody, "key"> = { name };
  if (input.category.trim()) body.category = input.category.trim();
  if (input.locationId) body.locationId = input.locationId;
  if (input.kind) body.kind = input.kind as AssetKind;
  if (serial) body.serialNumber = serial;
  if (input.condition) body.condition = input.condition as AssetCondition;
  if (input.purchaseDate) body.purchaseDate = `${input.purchaseDate}T00:00:00.000Z`;
  if (input.warrantyExpiresOn) {
    body.warrantyExpiresOn = `${input.warrantyExpiresOn}T00:00:00.000Z`;
  }
  if (canEditCosts) {
    const cost = input.purchaseCost.trim();
    if (cost) {
      const amount = Number(cost);
      if (!Number.isFinite(amount) || amount < 0 || !/^\d+(\.\d{1,2})?$/.test(cost)) {
        return { ok: false, message: "The purchase cost is a number with at most two decimals." };
      }
      body.purchaseCost = amount;
      const currency = input.currencyCode.trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) {
        return { ok: false, message: "Give the three-letter currency code." };
      }
      body.currencyCode = currency;
    }
    if (input.supplier.trim()) body.supplier = input.supplier.trim();
  }
  return { ok: true, body };
}

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : "");

/**
 * An edit sends the version the screen showed and only what changed; a cleared site is null.
 * The API refuses a stale version, so two keepers cannot overwrite each other.
 */
export function buildEditAssetPayload(
  before: WorkAsset,
  input: AssetFormInput,
  canEditCosts = false,
): Built<Record<string, unknown>> {
  const built = assetBody(input, canEditCosts);
  if (!built.ok) return built;
  const next = built.body;
  const body: Record<string, unknown> = { expectedVersion: before.version };
  if (next.name !== before.name) body.name = next.name;
  if (next.category !== undefined && next.category !== (before.category ?? "")) body.category = next.category;
  if ((input.locationId || null) !== (before.locationId ?? null)) body.locationId = input.locationId || null;
  if (next.kind !== undefined && next.kind !== before.kind) body.kind = next.kind;
  if (next.serialNumber !== undefined && next.serialNumber !== (before.serialNumber ?? "")) {
    body.serialNumber = next.serialNumber;
  }
  if (next.condition !== undefined && next.condition !== before.condition) body.condition = next.condition;
  if (input.purchaseDate && input.purchaseDate !== day(before.purchaseDate)) body.purchaseDate = next.purchaseDate;
  if (input.warrantyExpiresOn && input.warrantyExpiresOn !== day(before.warrantyExpiresOn)) {
    body.warrantyExpiresOn = next.warrantyExpiresOn;
  }
  if (canEditCosts) {
    if (next.purchaseCost !== undefined && String(next.purchaseCost) !== String(Number(before.purchaseCost ?? NaN))) {
      body.purchaseCost = next.purchaseCost;
      body.currencyCode = next.currencyCode;
    } else if (next.currencyCode !== undefined && next.currencyCode !== (before.currencyCode ?? "")) {
      body.currencyCode = next.currencyCode;
    }
    if (next.supplier !== undefined && next.supplier !== (before.supplier ?? "")) body.supplier = next.supplier;
  }
  if (Object.keys(body).length === 1) return { ok: false, message: "Nothing has changed." };
  return { ok: true, body };
}

export type UnconfirmedAsset = {
  assignmentId: string;
  assetId: string;
  assetKey: string;
  assetName: string;
  holderName: string | null;
  holderHidden: boolean;
  issuedAt: string;
  daysSinceIssue: number;
};
export type UnconfirmedPage = { olderThanDays: number; total: number; items: UnconfirmedAsset[] };

export function buildCreateAssetPayload(
  input: AssetFormInput,
  canEditCosts = false,
): Built<AssetBody> {
  const key = (input.key ?? "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/.test(key)) {
    return {
      ok: false,
      message: "The code is 2 to 40 letters, digits, dots, dashes or underscores.",
    };
  }
  const built = assetBody(input, canEditCosts);
  if (!built.ok) return built;
  return { ok: true, body: { key, ...built.body } };
}

export function buildReturnPayload(input: {
  condition: string;
  note: string;
  expectedAssignmentId?: string;
}): Built<{ condition: AssetCondition; note?: string; expectedAssignmentId?: string }> {
  if (!(ASSET_CONDITIONS as readonly string[]).includes(input.condition)) {
    return { ok: false, message: "Record the condition it came back in." };
  }
  return {
    ok: true,
    body: {
      condition: input.condition as AssetCondition,
      ...(input.note.trim() ? { note: input.note.trim() } : {}),
      ...(input.expectedAssignmentId ? { expectedAssignmentId: input.expectedAssignmentId } : {}),
    },
  };
}

export function buildTransferPayload(input: {
  assigneeKind: string;
  assigneeId: string;
  condition: string;
  note: string;
  expectedAssignmentId?: string;
}): Built<{
  assigneeKind: AssigneeKind;
  assigneeId: string;
  condition: AssetCondition;
  note?: string;
  expectedAssignmentId?: string;
}> {
  if (!(ASSIGNEE_KINDS as readonly string[]).includes(input.assigneeKind)) {
    return { ok: false, message: "Choose who or where it goes." };
  }
  if (!input.assigneeId) return { ok: false, message: "Choose the new holder." };
  if (!(ASSET_CONDITIONS as readonly string[]).includes(input.condition)) {
    return { ok: false, message: "Record the condition it is leaving in." };
  }
  return {
    ok: true,
    body: {
      assigneeKind: input.assigneeKind as AssigneeKind,
      assigneeId: input.assigneeId,
      condition: input.condition as AssetCondition,
      ...(input.note.trim() ? { note: input.note.trim() } : {}),
      ...(input.expectedAssignmentId ? { expectedAssignmentId: input.expectedAssignmentId } : {}),
    },
  };
}

export function buildAssignPayload(input: {
  assigneeKind: string;
  assigneeId: string;
  startsAt: string;
  condition?: string;
}): Built<{
  assigneeKind: AssigneeKind;
  assigneeId: string;
  startsAt?: string;
  condition?: AssetCondition;
}> {
  if (!(ASSIGNEE_KINDS as readonly string[]).includes(input.assigneeKind)) {
    return { ok: false, message: "Choose who or where it is assigned." };
  }
  if (!input.assigneeId) return { ok: false, message: "Choose the assignee." };
  return {
    ok: true,
    body: {
      assigneeKind: input.assigneeKind as AssigneeKind,
      assigneeId: input.assigneeId,
      ...(input.startsAt ? { startsAt: isoFromLocalDateTime(input.startsAt) } : {}),
      ...(input.condition && (ASSET_CONDITIONS as readonly string[]).includes(input.condition)
        ? { condition: input.condition as AssetCondition }
        : {}),
    },
  };
}

export function buildPlanMaintenancePayload(input: {
  type: string;
  plannedFor: string;
  notes: string;
}): Built<{ type: MaintenanceType; plannedFor: string; notes?: string }> {
  if (!(MAINTENANCE_TYPES as readonly string[]).includes(input.type)) {
    return { ok: false, message: "Choose the kind of maintenance." };
  }
  if (!input.plannedFor) return { ok: false, message: "Say when it is planned." };
  return {
    ok: true,
    body: {
      type: input.type as MaintenanceType,
      plannedFor: isoFromLocalDateTime(input.plannedFor),
      ...(input.notes.trim() ? { notes: input.notes.trim() } : {}),
    },
  };
}

export function buildCompleteMaintenancePayload(input: {
  performedAt: string;
  notes: string;
}): Built<{ performedAt: string; notes?: string }> {
  if (!input.performedAt) return { ok: false, message: "Say when it was done." };
  return {
    ok: true,
    body: {
      performedAt: isoFromLocalDateTime(input.performedAt),
      ...(input.notes.trim() ? { notes: input.notes.trim() } : {}),
    },
  };
}

export function buildReasonPayload(reason: string, prompt: string): Built<{ reason: string }> {
  return reason.trim().length < 3
    ? { ok: false, message: prompt }
    : { ok: true, body: { reason: reason.trim() } };
}
