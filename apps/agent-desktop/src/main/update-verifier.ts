import { createPublicKey, verify, type KeyObject } from "node:crypto";

/*
 * Decides whether an update manifest may be acted on (DP-MASTER WP-16.S5).
 * Pure and Electron-free so every refusal is unit-tested.
 *
 * `electron-updater` already verifies the installer's sha512 against the
 * manifest. This module closes the gap above that: the MANIFEST itself must be
 * authentic (Ed25519 detached signature, key pinned in the build), must name a
 * strictly newer version (no downgrade, no replay of an older signed manifest),
 * and must come from the STABLE channel (no auto-update to an unreviewed build).
 *
 * Fail closed once a key is pinned. A build without a pinned key (an installer
 * produced before the signing key is provisioned) keeps the previous behaviour
 * - HTTPS feed, authenticated, sha512-verified download - and says so in the
 * verdict so the caller logs it; it is never a silent downgrade of the policy.
 */

export const UPDATE_MANIFEST_SIGNATURE_VERSION = "dp-update-v1";

export interface UpdateManifestInfo {
  version?: unknown;
  path?: unknown;
  sha512?: unknown;
  releaseDate?: unknown;
  files?: unknown;
  dpChannel?: unknown;
  dpSignature?: unknown;
  dpSignatureVersion?: unknown;
}

export type UpdateVerdict =
  | { ok: true; signatureEnforced: boolean }
  | { ok: false; reason: UpdateRefusalReason };

export type UpdateRefusalReason =
  | "malformed-manifest"
  | "not-newer"
  | "prerelease"
  | "wrong-channel"
  | "unsigned"
  | "bad-signature"
  | "insecure-feed";

/** Layout shared with services/api update-manifest-signature.ts (golden vectors in both specs). */
export function canonicalUpdateManifest(fields: {
  version: string;
  sha512: string;
  size: number;
  fileName: string;
  channel: string;
  releaseDate: string;
}): string {
  return [
    UPDATE_MANIFEST_SIGNATURE_VERSION,
    fields.version,
    fields.sha512,
    String(fields.size),
    fields.fileName,
    fields.channel,
    fields.releaseDate,
  ].join("\n");
}

export function loadPinnedPublicKey(raw: string): KeyObject | null {
  const value = raw.trim();
  if (!value) return null;
  let pem = value.replace(/\\n/g, "\n");
  if (!pem.includes("-----BEGIN")) {
    pem = Buffer.from(value, "base64").toString("utf8");
  }
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== "ed25519") {
    throw new Error("The pinned update key must be an Ed25519 public key.");
  }
  return key;
}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

function parseVersion(v: string): { parts: number[]; pre: string | null } | null {
  const m = SEMVER.exec(v.trim());
  if (!m) return null;
  return { parts: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ?? null };
}

/** > 0 when a is newer than b. Pre-release ranks below its release. */
export function compareSemver(a: string, b: string): number | null {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i += 1) {
    if (x.parts[i] !== y.parts[i]) return x.parts[i] - y.parts[i];
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === null) return 1;
  if (y.pre === null) return -1;
  return x.pre < y.pre ? -1 : 1;
}

export function isSecureFeedUrl(feedUrl: string): boolean {
  try {
    const url = new URL(feedUrl);
    if (url.protocol === "https:") return true;
    return (
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    );
  } catch {
    return false;
  }
}

function firstFile(info: UpdateManifestInfo): { url: string; size: number } | null {
  if (!Array.isArray(info.files) || info.files.length === 0) return null;
  const f = info.files[0] as { url?: unknown; size?: unknown };
  if (typeof f.url !== "string" || typeof f.size !== "number") return null;
  return { url: f.url, size: f.size };
}

export function evaluateUpdateManifest(input: {
  info: UpdateManifestInfo;
  currentVersion: string;
  feedUrl: string;
  /** Null when this build has no pinned key. */
  publicKey: KeyObject | null;
}): UpdateVerdict {
  const { info, currentVersion, feedUrl, publicKey } = input;

  if (!isSecureFeedUrl(feedUrl)) return { ok: false, reason: "insecure-feed" };

  const file = firstFile(info);
  if (
    typeof info.version !== "string" ||
    typeof info.sha512 !== "string" ||
    !info.sha512 ||
    typeof info.releaseDate !== "string" ||
    !file ||
    file.size <= 0 ||
    // A bare file name only: no path traversal, no scheme, no separators.
    !/^[A-Za-z0-9._-]+$/.test(file.url) ||
    (typeof info.path === "string" && info.path !== file.url)
  ) {
    return { ok: false, reason: "malformed-manifest" };
  }

  const parsed = parseVersion(info.version);
  if (!parsed) return { ok: false, reason: "malformed-manifest" };
  // `allowPrerelease` is off in the updater; a pre-release tag in a STABLE
  // manifest is a mislabelled build, never an update to take.
  if (parsed.pre !== null) return { ok: false, reason: "prerelease" };

  const order = compareSemver(info.version, currentVersion);
  if (order === null || order <= 0) return { ok: false, reason: "not-newer" };

  if (info.dpChannel !== undefined && info.dpChannel !== "STABLE") {
    return { ok: false, reason: "wrong-channel" };
  }

  if (!publicKey) {
    return { ok: true, signatureEnforced: false };
  }

  if (
    typeof info.dpSignature !== "string" ||
    info.dpSignatureVersion !== UPDATE_MANIFEST_SIGNATURE_VERSION ||
    info.dpChannel !== "STABLE"
  ) {
    return { ok: false, reason: "unsigned" };
  }

  const signed = canonicalUpdateManifest({
    version: info.version,
    sha512: info.sha512,
    size: file.size,
    fileName: file.url,
    channel: info.dpChannel,
    releaseDate: info.releaseDate,
  });

  let valid = false;
  try {
    valid = verify(
      null,
      Buffer.from(signed, "utf8"),
      publicKey,
      Buffer.from(info.dpSignature, "base64"),
    );
  } catch {
    valid = false;
  }
  return valid ? { ok: true, signatureEnforced: true } : { ok: false, reason: "bad-signature" };
}
