import { createHash } from 'node:crypto';

/*
 * DP-MASTER WP-13.S3. The pure rules of a policy acknowledgement: what is hashed, what counts as a
 * drawn signature, who is overdue and what a newer policy version is. Kept apart from the service so
 * the rules can be proved without a database.
 *
 * An acknowledgement here is an INTERNAL RECORD that a named person accepted a named version of a
 * policy at a time. It is not claimed to be a legally qualified electronic signature and nothing in
 * this module, its API or its screens says it is. Whether any document needs one is an owner/legal
 * decision tracked separately (see the slice's open owner decision).
 */

/** The exact words a person accepts. Stored verbatim on every acknowledgement; wording is a legal-review item. */
export const ACKNOWLEDGEMENT_STATEMENT =
  'I have read and understood this policy.';

export const SIGNATURE_IMAGE_PREFIX = 'data:image/png;base64,';
/** A drawn signature is a small PNG; anything larger is a pasted picture, not a signature. */
export const SIGNATURE_IMAGE_MAX_CHARS = 120_000;

/** JSON with sorted keys, so the same content always hashes to the same value. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
    .join(',')}}`;
}

export function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** What a person is shown and signs: the policy as it stood, the summary text and the statement. */
export function contentHashOf(input: {
  policyId: string;
  policyVersion: number;
  policyData: unknown;
  summary: string;
}): string {
  return sha256(
    canonicalJson({
      policyId: input.policyId,
      policyVersion: input.policyVersion,
      policyData: input.policyData,
      summary: input.summary,
      statement: ACKNOWLEDGEMENT_STATEMENT,
    }),
  );
}

export type SignaturePayload = {
  method: 'TYPED' | 'DRAWN';
  signerName: string;
  signatureImage?: string | null;
};

/** The reason a signature payload cannot be accepted, or null. */
export function signatureProblem(input: SignaturePayload): string | null {
  if (input.signerName.trim().length < 2) {
    return 'Type your full name.';
  }
  if (input.method === 'TYPED') {
    return input.signatureImage
      ? 'A typed acknowledgement carries no drawing.'
      : null;
  }
  const image = input.signatureImage ?? '';
  if (!image.startsWith(SIGNATURE_IMAGE_PREFIX)) {
    return 'Draw your signature in the box.';
  }
  if (image.length > SIGNATURE_IMAGE_MAX_CHARS) {
    return 'The drawing is too large.';
  }
  const body = image.slice(SIGNATURE_IMAGE_PREFIX.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(body) || body.length < 100) {
    return 'The drawing is empty or not a picture.';
  }
  return null;
}

/** A day label (YYYY-MM-DD) in UTC; the due date is a calendar day, not an instant. */
export function dayLabel(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Overdue means the due day has passed (strictly before today) and nothing was acknowledged. */
export function isOverdue(
  dueOn: Date | null,
  acknowledged: boolean,
  now: Date,
): boolean {
  if (acknowledged || !dueOn) return false;
  return dayLabel(dueOn) < dayLabel(now);
}

/**
 * A campaign can be moved to a newer version of the policy when the policy now carries a higher
 * version number, or was edited in place so that what people would be shown no longer hashes to
 * what they accepted.
 */
export function hasNewerVersion(
  campaign: { policyVersion: number; contentHash: string },
  current: { policyVersion: number; contentHash: string },
): boolean {
  return (
    current.policyVersion > campaign.policyVersion ||
    current.contentHash !== campaign.contentHash
  );
}

/** A reminder is allowed at most once a day per campaign. */
export const REMINDER_INTERVAL_MS = 24 * 60 * 60 * 1000;
export function canRemind(lastRemindedAt: Date | null, now: Date): boolean {
  return (
    !lastRemindedAt ||
    now.getTime() - lastRemindedAt.getTime() >= REMINDER_INTERVAL_MS
  );
}
