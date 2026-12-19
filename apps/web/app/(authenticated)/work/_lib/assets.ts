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
  skip?: number;
  take?: number;
}): string {
  const params = new URLSearchParams();
  if (input.status) params.set("status", input.status);
  if (input.skip) params.set("skip", String(input.skip));
  params.set("take", String(input.take ?? 50));
  return params.toString();
}

export function buildCreateAssetPayload(input: {
  key: string;
  name: string;
  category: string;
  locationId: string;
}): Built<{ key: string; name: string; category?: string; locationId?: string }> {
  const key = input.key.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/.test(key)) {
    return {
      ok: false,
      message: "The code is 2 to 40 letters, digits, dots, dashes or underscores.",
    };
  }
  const name = input.name.trim();
  if (name.length < 2) return { ok: false, message: "Name the asset." };
  return {
    ok: true,
    body: {
      key,
      name,
      ...(input.category.trim() ? { category: input.category.trim() } : {}),
      ...(input.locationId ? { locationId: input.locationId } : {}),
    },
  };
}

export function buildAssignPayload(input: {
  assigneeKind: string;
  assigneeId: string;
  startsAt: string;
}): Built<{ assigneeKind: AssigneeKind; assigneeId: string; startsAt?: string }> {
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
