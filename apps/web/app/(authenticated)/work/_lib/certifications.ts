import { isCalendarDay } from "./training-assignments";
import type { Built } from "./labor-cost";

/*
 * WP-12.S6. Certificates on the client. The API is the authority on who may record, verify and
 * see a full number; this holds the shapes, labels and the validation that builds the bodies.
 */
export type CertificateState = "PENDING" | "VALID" | "EXPIRING" | "EXPIRED" | "REVOKED" | "SUPERSEDED";

export const CERTIFICATE_STATE_LABELS: Record<CertificateState, string> = {
  PENDING: "Awaiting verification",
  VALID: "Valid",
  EXPIRING: "Expiring soon",
  EXPIRED: "Expired",
  REVOKED: "Revoked",
  SUPERSEDED: "Renewed",
};

export type Certificate = {
  id: string;
  employeeId: string;
  employeeName: string;
  typeId: string;
  typeName: string;
  issuer: string | null;
  number: string | null;
  numberMasked: string | null;
  issuedOn: string;
  expiresOn: string | null;
  state: CertificateState;
  revokeReason: string | null;
  renewedFromId: string | null;
  renewedById: string | null;
  daysLeft: number | null;
};

export type CertificateList = { items: Certificate[]; total: number; page: number; pageSize: number };

export type CertificateType = {
  id: string;
  key: string;
  name: string;
  validityMonths: number | null;
  reminderOffsetsDays: number[];
  requiresEvidence: boolean;
  isArchived: boolean;
  certificateCount: number;
};

export type CertificateForm = {
  typeId: string;
  issuer: string;
  number: string;
  issuedOn: string;
  expiresOn: string;
};

export function buildCertificatePayload(form: CertificateForm, withType: boolean): Built<Record<string, string>> {
  if (withType && !form.typeId) return { ok: false, message: "Choose a certificate type." };
  if (!form.issuedOn) return { ok: false, message: "Enter the issue date." };
  if (!isCalendarDay(form.issuedOn)) return { ok: false, message: "Enter the issue date as a calendar date." };
  if (form.expiresOn && !isCalendarDay(form.expiresOn)) {
    return { ok: false, message: "Enter the expiry date as a calendar date." };
  }
  if (form.expiresOn && form.expiresOn < form.issuedOn) {
    return { ok: false, message: "The expiry date is before the issue date." };
  }
  const payload: Record<string, string> = { issuedOn: form.issuedOn };
  if (withType) payload.typeId = form.typeId;
  if (form.issuer.trim()) payload.issuer = form.issuer.trim();
  if (form.number.trim()) payload.number = form.number.trim();
  if (form.expiresOn) payload.expiresOn = form.expiresOn;
  return { ok: true, payload };
}

export type TypeForm = { name: string; validityMonths: string; offsets: string; requiresEvidence: boolean };

export function buildTypePayload(form: TypeForm): Built<{
  name: string;
  validityMonths?: number;
  reminderOffsetsDays: number[];
  requiresEvidence: boolean;
}> {
  const name = form.name.trim();
  if (name.length < 2) return { ok: false, message: "Enter a type name." };
  let validityMonths: number | undefined;
  if (form.validityMonths.trim()) {
    validityMonths = Number(form.validityMonths);
    if (!Number.isInteger(validityMonths) || validityMonths < 1 || validityMonths > 600) {
      return { ok: false, message: "Validity is a whole number of months, at least 1." };
    }
  }
  const offsets = form.offsets
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .map(Number);
  if (offsets.some((n) => !Number.isInteger(n) || n < 1 || n > 730) || offsets.length > 6) {
    return { ok: false, message: "Reminder days are up to six whole numbers, separated by commas." };
  }
  return {
    ok: true,
    payload: {
      name,
      ...(validityMonths ? { validityMonths } : {}),
      reminderOffsetsDays: offsets.length ? offsets : [60, 30, 7],
      requiresEvidence: form.requiresEvidence,
    },
  };
}
