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
  providerKey: string;
  providerConfig: { script?: string[] } | null;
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
  resource: {
    id: string;
    key: string;
    name: string;
    kind: AccessKind;
    archived: boolean;
    ownerName: string | null;
    providerKey: string;
  };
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
export type ProvisioningProvider = { key: string; label: string };
export type ProvisioningAttemptStatus = "PENDING" | "CONFIRMED" | "FAILED" | "UNCERTAIN";
export type ProvisioningAttempt = {
  id: string;
  operation: "PROVISION" | "REVOKE";
  attemptNo: number;
  providerKey: string;
  status: ProvisioningAttemptStatus;
  externalReference: string | null;
  failureReason: string | null;
  createdAt: string;
  settledAt: string | null;
};

export const ATTEMPT_STATUS_LABELS: Record<ProvisioningAttemptStatus, string> = {
  PENDING: "Waiting for the provider",
  CONFIRMED: "Confirmed",
  FAILED: "Refused",
  UNCERTAIN: "No answer",
};

export function attemptTone(status: ProvisioningAttemptStatus): Tone {
  switch (status) {
    case "CONFIRMED":
      return "good";
    case "FAILED":
      return "danger";
    default:
      return "warning";
  }
}

/** The label of a provider, falling back to its key for one this screen has not met. */
export function providerLabel(providers: ProvisioningProvider[], key: string): string {
  return providers.find((provider) => provider.key === key)?.label ?? key;
}

/** A request is sent to a provider only while it waits on one, and a manual provider has no one to send to. */
export function canSendToProvider(request: AccessRequest): boolean {
  return (
    request.can.confirmProvisioned &&
    request.resource.providerKey !== "manual" &&
    (request.status === "PROVISION_PENDING" || request.status === "REVOKE_PENDING")
  );
}

export function buildDispatchPayload(
  request: Pick<AccessRequest, "id" | "status">,
): Built<{ requestId: string; operation: "PROVISION" | "REVOKE" }> {
  if (request.status === "PROVISION_PENDING") {
    return { ok: true, body: { requestId: request.id, operation: "PROVISION" } };
  }
  if (request.status === "REVOKE_PENDING") {
    return { ok: true, body: { requestId: request.id, operation: "REVOKE" } };
  }
  return { ok: false, message: "Nothing is waiting on a provider." };
}

export const MOCK_ANSWERS = ["CONFIRMED", "FAILED", "UNCERTAIN", "LOST_RESPONSE", "PENDING"] as const;

/** The scripted answers of the testing provider, typed as a comma separated list. */
export function parseScript(text: string): Built<string[]> {
  const tokens = text
    .split(/[\s,]+/)
    .map((token) => token.trim().toUpperCase())
    .filter(Boolean);
  if (tokens.length === 0 || tokens.length > 10) {
    return { ok: false, message: "Give between 1 and 10 answers." };
  }
  const bad = tokens.find((token) => !(MOCK_ANSWERS as readonly string[]).includes(token));
  if (bad) return { ok: false, message: `Answers are ${MOCK_ANSWERS.join(", ")}.` };
  return { ok: true, body: tokens };
}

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
  providerKey: string;
  script: string;
}): Built<Record<string, unknown>> {
  const key = input.key.trim();
  const name = input.name.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(key)) {
    return { ok: false, message: "The code uses letters, digits, dots, dashes and underscores." };
  }
  if (!name) return { ok: false, message: "Name the resource." };
  const provider = providerFields(input.providerKey, input.script);
  if (!provider.ok) return provider;
  return {
    ok: true,
    body: {
      ...provider.body,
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
    providerKey: string;
    script: string;
  },
): Built<Record<string, unknown>> {
  const name = input.name.trim();
  if (!name) return { ok: false, message: "Name the resource." };
  const provider = providerFields(input.providerKey, input.script);
  if (!provider.ok) return provider;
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
  const beforeScript = (before.providerConfig?.script ?? []).join(",");
  const afterScript = Array.isArray(provider.body.providerConfig?.script)
    ? provider.body.providerConfig.script.join(",")
    : "";
  if (input.providerKey !== before.providerKey || afterScript !== beforeScript) {
    body.providerKey = provider.body.providerKey;
    if (provider.body.providerConfig) body.providerConfig = provider.body.providerConfig;
  }
  if (Object.keys(body).length === 1) return { ok: false, message: "Nothing has changed." };
  return { ok: true, body };
}

/** The provider fields of a catalogue body: settings travel only with the testing provider. */
function providerFields(
  providerKey: string,
  script: string,
): Built<{ providerKey: string; providerConfig?: { script: string[] } }> {
  if (providerKey !== "mock") return { ok: true, body: { providerKey } };
  const parsed = parseScript(script);
  if (!parsed.ok) return parsed;
  return { ok: true, body: { providerKey, providerConfig: { script: parsed.body } } };
}

export type ProvisioningCredential = {
  id: string;
  providerKey: string;
  label: string;
  createdAt: string;
  revokedAt: string | null;
};
export type ProvisioningCredentialPage = { items: ProvisioningCredential[] };
export type CreatedCredential = { id: string; providerKey: string; label: string; secret: string };

export function buildCredentialPayload(input: {
  providerKey: string;
  label: string;
}): Built<{ providerKey: string; label: string }> {
  const label = input.label.trim();
  if (!input.providerKey) return { ok: false, message: "Choose the provider." };
  if (label.length < 3) return { ok: false, message: "Name the credential in at least 3 characters." };
  if (label.length > 80) return { ok: false, message: "The label is at most 80 characters." };
  return { ok: true, body: { providerKey: input.providerKey, label } };
}
