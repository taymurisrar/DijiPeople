import {
  createPrivateKey,
  sign as cryptoSign,
  type KeyObject,
} from 'node:crypto';

/*
 * Detached Ed25519 signature over the desktop agent's update manifest
 * (DP-MASTER WP-16.S5, decision D-WP16-UPDATE-SIGNING).
 *
 * WHY. `electron-updater` verifies the installer's sha512 against the digest in
 * `latest.yml`. That proves the download matches the MANIFEST; it proves nothing
 * about the manifest itself, which arrives over a channel an intercepting proxy
 * (common on corporate devices) or a compromised feed host controls. Pinning a
 * public key in the agent and signing the manifest here moves the trust root
 * from "whoever answers the feed" to "whoever holds the signing key".
 *
 * The signature covers exactly the fields that decide what gets installed and
 * from which channel, in a fixed, versioned, newline-separated layout — no JSON
 * canonicalisation to disagree about. `apps/agent-desktop/src/main/
 * update-verifier.ts` rebuilds the same string; both sides pin a golden vector
 * (`update-manifest-signature.spec.ts` / `update-verifier.spec.ts`) so neither
 * can drift without a test failing.
 *
 * ADDITIVE ON THE WIRE. The signature rides in extra YAML keys that existing
 * installers ignore, so shipping this cannot strand a deployed agent.
 */

export const UPDATE_MANIFEST_SIGNATURE_VERSION = 'dp-update-v1';

export interface SignedManifestFields {
  version: string;
  sha512: string;
  size: number;
  fileName: string;
  /** Always the catalogue channel name, e.g. `STABLE`. */
  channel: string;
  /** ISO-8601, as written into `releaseDate`. */
  releaseDate: string;
}

export function canonicalUpdateManifest(fields: SignedManifestFields): string {
  return [
    UPDATE_MANIFEST_SIGNATURE_VERSION,
    fields.version,
    fields.sha512,
    String(fields.size),
    fields.fileName,
    fields.channel,
    fields.releaseDate,
  ].join('\n');
}

/**
 * Accepts a PEM (with real or escaped `\n` newlines, as hosting dashboards
 * mangle them) or the base64 of a PEM. Returns null for blank input and throws
 * for a value that is present but is not an Ed25519 private key, so a typo is
 * a loud boot-time-visible failure rather than a silently unsigned feed.
 */
export function loadUpdateSigningKey(
  raw: string | undefined,
): KeyObject | null {
  const value = (raw ?? '').trim();
  if (!value) return null;

  let pem = value.replace(/\\n/g, '\n');
  if (!pem.includes('-----BEGIN')) {
    pem = Buffer.from(value, 'base64').toString('utf8');
  }

  const key = createPrivateKey(pem);
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error('AGENT_UPDATE_SIGNING_PRIVATE_KEY must be an Ed25519 key.');
  }
  return key;
}

export function signUpdateManifest(
  key: KeyObject,
  fields: SignedManifestFields,
): string {
  return cryptoSign(
    null,
    Buffer.from(canonicalUpdateManifest(fields), 'utf8'),
    key,
  ).toString('base64');
}
