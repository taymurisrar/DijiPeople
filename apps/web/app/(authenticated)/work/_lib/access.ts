/*
 * DP-MASTER WP-14.S3. The pure rules behind the access screens: labels, tones and the exact
 * request bodies the API accepts (an unknown field is a 400). The API stays the authority on
 * who may take each step; the `can` flags it returns only decide which buttons are drawn.
 */
import type { Built, Tone } from "./blockers";

export const ACCESS_KINDS = [
  "APPLICATION",
  "SYSTEM",
  "FOLDER",
  "VPN",
  "DEVICE_POLICY",
  "OTHER",
] as const;
export type AccessKind = (typeof ACCESS_KINDS)[number];
export const ACCESS_KIND_LABELS: Record<AccessKind, string> = {
  APPLICATION: "Application",
  SYSTEM: "System",
  FOLDER: "Shared folder",
  VPN: "VPN",
  DEVICE_POLICY: "Device policy",
  OTHER: "Other",
};

export type AccessStatus =
  | "REQUESTED"
  | "APPROVED"
  | "REJECTED"
  | "PROVISION_PENDING"
  | "PROVISIONED"
  | "REVOKE_PENDING"
  | "REVOKED"
  | "CANCELLED";

export const ACCESS_STATUS_LABELS: Record<AccessStatus, string> = {
  REQUESTED: "Awaiting decision",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  PROVISION_PENDING: "Being provisioned",
  PROVISIONED: "Access granted",
  REVOKE_PENDING: "Removal pending",
  REVOKED: "Access removed",
  CANCELLED: "Cancelled",
};

export function accessStatusTone(status: AccessStatus): Tone {
  switch (status) {
    case "PROVISIONED":
      return "good";
    case "REJECTED":
    case "CANCELLED":
    case "REVOKED":
      return "muted";
    default:
      return "warning";
  }
}

export type AccessResource = {
  id: string;
  key: string;
  name: string;
  kind: AccessKind;
  description: string | null;
  ownerEmployeeId: string | null;
  ownerName: string | null;
  provisionerEmployeeId: string | null;
  provisionerName: string | null;
  archived: boolean;
  version: number;
};
export type AccessResourcePage = { total: number; items: AccessResource[] };

export type AccessActions = {
  approve: boolean;
  reject: boolean;
  cancel: boolean;
  startProvisioning: boolean;
  confirmProvisioned: boolean;
  reportFailure: boolean;
  requestRevoke: boolean;
  confirmRevoked: boolean;
};

export type AccessRequest = {
  id: string;
  status: AccessStatus;
  version: number;
  resource: { id: string; key: string; name: string; kind: AccessKind; archived: boolean; ownerName: string | null };
  employeeName: string | null;
  forMe: boolean;
  requestedByName: string | null;
  justification: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  provisionedAt: string | null;
  provisionedByName: string | null;
  confirmationReference: string | null;
  failedAt: string | null;
  failureReason: string | null;
  revokeReason: string | null;
  createdAt: string;
  can: AccessActions;
};
export type AccessRequestPage = { total: number; items: AccessRequest[] };
export type AccessEvent = {
  fromStatus: AccessStatus | null;
  toStatus: AccessStatus;
  actorName: string | null;
  note: string | null;
  createdAt: string;
};
export type AccessRequestDetail = AccessRequest & { events: AccessEvent[] };

export type AccessScope = "" | "mine" | "approve" | "provision";
export const ACCESS_SCOPE_OPTIONS: { value: AccessScope; label: string }[] = [
  { value: "", label: "Everything I can see" },
  { value: "mine", label: "My requests" },
  { value: "approve", label: "Waiting for my decision" },
  { value: "provision", label: "Waiting for me to provision" },
];

/** The next thing to do with a request, in the words a person would use. */
export function nextStepLabel(status: AccessStatus): string {
  switch (status) {
    case "REQUESTED":
      return "Decision needed";
    case "APPROVED":
      return "Ready to provision";
    case "PROVISION_PENDING":
      return "Confirm once the access exists";
    case "REVOKE_PENDING":
      return "Confirm once the access is removed";
    default:
      return "";
  }
}

const MIN_JUSTIFICATION = 10;

export function buildRequestPayload(input: {
  resourceId: string;
  employeeId: string;
  justification: string;
}): Built<{ resourceId: string; employeeId?: string; justification: string }> {
  const justification = input.justification.trim();
  if (!input.resourceId) return { ok: false, message: "Choose what you need access to." };
  if (justification.length < MIN_JUSTIFICATION) {
    return { ok: false, message: `Say why you need it, in at least ${MIN_JUSTIFICATION} characters.` };
  }
  if (justification.length > 1000) {
    return { ok: false, message: "The reason is at most 1000 characters." };
  }
  return {
    ok: true,
    body: {
      resourceId: input.resourceId,
      ...(input.employeeId ? { employeeId: input.employeeId } : {}),
      justification,
    },
  };
}

export function buildNotePayload(note: string, required: boolean): Built<{ note?: string }> {
  const trimmed = note.trim();
  if (required && !trimmed) return { ok: false, message: "Say why." };
  if (trimmed.length > 500) return { ok: false, message: "The note is at most 500 characters." };
  return { ok: true, body: trimmed ? { note: trimmed } : {} };
}

export function buildReasonPayload(reason: string): Built<{ reason: string }> {
  const trimmed = reason.trim();
  if (trimmed.length < 5) return { ok: false, message: "Give a reason of at least 5 characters." };
  if (trimmed.length > 500) return { ok: false, message: "The reason is at most 500 characters." };
  return { ok: true, body: { reason: trimmed } };
}

export function buildReferencePayload(reference: string): Built<{ reference?: string }> {
  const trimmed = reference.trim();
  if (trimmed.length > 200) return { ok: false, message: "The reference is at most 200 characters." };
  return { ok: true, body: trimmed ? { reference: trimmed } : {} };
}

export function buildResourcePayload(input: {
  key: string;
  name: string;
  kind: AccessKind;
  description: string;
  ownerEmployeeId: string;
  provisionerEmployeeId: string;
}): Built<Record<string, unknown>> {
  const key = input.key.trim();
  const name = input.name.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(key)) {
    return { ok: false, message: "The code uses letters, digits, dots, dashes and underscores." };
  }
  if (!name) return { ok: false, message: "Name the resource." };
  return {
    ok: true,
    body: {
      key,
      name,
      kind: input.kind,
      ...(input.description.trim() ? { description: input.description.trim() } : {}),
      ...(input.ownerEmployeeId ? { ownerEmployeeId: input.ownerEmployeeId } : {}),
      ...(input.provisionerEmployeeId ? { provisionerEmployeeId: input.provisionerEmployeeId } : {}),
    },
  };
}

/** An edit sends only what changed, with the version the screen showed. A cleared person is null. */
export function buildResourceEdit(
  before: AccessResource,
  input: {
    name: string;
    kind: AccessKind;
    description: string;
    ownerEmployeeId: string;
    provisionerEmployeeId: string;
  },
): Built<Record<string, unknown>> {
  const name = input.name.trim();
  if (!name) return { ok: false, message: "Name the resource." };
  const body: Record<string, unknown> = { expectedVersion: before.version };
  if (name !== before.name) body.name = name;
  if (input.kind !== before.kind) body.kind = input.kind;
  if (input.description.trim() !== (before.description ?? "")) body.description = input.description.trim();
  if (input.ownerEmployeeId !== (before.ownerEmployeeId ?? "")) {
    body.ownerEmployeeId = input.ownerEmployeeId || null;
  }
  if (input.provisionerEmployeeId !== (before.provisionerEmployeeId ?? "")) {
    body.provisionerEmployeeId = input.provisionerEmployeeId || null;
  }
  if (Object.keys(body).length === 1) return { ok: false, message: "Nothing has changed." };
  return { ok: true, body };
}
