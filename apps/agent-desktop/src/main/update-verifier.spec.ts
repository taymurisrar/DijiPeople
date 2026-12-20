import { generateKeyPairSync, sign } from "node:crypto";
import {
  canonicalUpdateManifest,
  compareSemver,
  evaluateUpdateManifest,
  isSecureFeedUrl,
  loadPinnedPublicKey,
  type UpdateManifestInfo,
} from "./update-verifier";

/*
 * WP-16.S5. Golden vector shared with
 * services/api/src/modules/app-releases/update-manifest-signature.spec.ts: the
 * API signs, this module verifies, and the two workspaces share no package, so
 * both pin the same bytes. TEST-ONLY key (all-0x07 seed).
 */
const TEST_PUBLIC_KEY_PEM =
  "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA6kpsY+KcUgq+9VB7Ey7F+ZVHdq6+vnuSQh7qaRRG0iw=\n-----END PUBLIC KEY-----\n";
const GOLDEN_CANONICAL =
  "dp-update-v1\n1.2.0\nc2hhNTEy\n84215296\nDijiPeople-Agent-Setup-1.2.0.exe\nSTABLE\n2026-12-01T09:00:00.000Z";
const GOLDEN_SIGNATURE =
  "mNwPAnvpYSKG3O50CCaeqt0bLrYrcPZL+PDR447L5nLIIB4ALQymUjS0MCKl0KmciRRpes0WZjjY77XyC1skBg==";

const FEED = "https://api.dijipeople.test/api/app-releases/feed/agent-desktop";
const key = loadPinnedPublicKey(TEST_PUBLIC_KEY_PEM);

function signedInfo(overrides: Partial<UpdateManifestInfo> = {}): UpdateManifestInfo {
  return {
    version: "1.2.0",
    path: "DijiPeople-Agent-Setup-1.2.0.exe",
    sha512: "c2hhNTEy",
    releaseDate: "2026-12-01T09:00:00.000Z",
    files: [{ url: "DijiPeople-Agent-Setup-1.2.0.exe", sha512: "c2hhNTEy", size: 84215296 }],
    dpChannel: "STABLE",
    dpSignatureVersion: "dp-update-v1",
    dpSignature: GOLDEN_SIGNATURE,
    ...overrides,
  };
}

const evaluate = (info: UpdateManifestInfo, extra: { currentVersion?: string; feedUrl?: string; pinned?: boolean } = {}) =>
  evaluateUpdateManifest({
    info,
    currentVersion: extra.currentVersion ?? "1.1.0",
    feedUrl: extra.feedUrl ?? FEED,
    publicKey: extra.pinned === false ? null : key,
  });

describe("update manifest verification (WP-16.S5)", () => {
  it("canonical layout equals the API's golden string", () => {
    expect(
      canonicalUpdateManifest({
        version: "1.2.0",
        sha512: "c2hhNTEy",
        size: 84215296,
        fileName: "DijiPeople-Agent-Setup-1.2.0.exe",
        channel: "STABLE",
        releaseDate: "2026-12-01T09:00:00.000Z",
      }),
    ).toBe(GOLDEN_CANONICAL);
  });

  it("accepts the API-signed golden manifest", () => {
    expect(evaluate(signedInfo())).toEqual({ ok: true, signatureEnforced: true });
  });

  it.each([
    ["version", { version: "1.2.1" }],
    ["sha512", { sha512: "c2hhNTEz", files: [{ url: "DijiPeople-Agent-Setup-1.2.0.exe", sha512: "c2hhNTEz", size: 84215296 }] }],
    ["size", { files: [{ url: "DijiPeople-Agent-Setup-1.2.0.exe", sha512: "c2hhNTEy", size: 1 }] }],
    ["file name", { path: "evil.exe", files: [{ url: "evil.exe", sha512: "c2hhNTEy", size: 84215296 }] }],
    ["release date", { releaseDate: "2026-12-02T09:00:00.000Z" }],
  ])("refuses a manifest whose %s was tampered after signing", (_n, patch) => {
    const verdict = evaluate(signedInfo(patch as Partial<UpdateManifestInfo>));
    expect(verdict).toEqual({ ok: false, reason: "bad-signature" });
  });

  it("refuses an unsigned manifest once a key is pinned (fail closed)", () => {
    const { dpSignature: _s, dpSignatureVersion: _v, ...rest } = signedInfo();
    expect(evaluate(rest)).toEqual({ ok: false, reason: "unsigned" });
  });

  it("refuses a signature produced by a different key", () => {
    const other = generateKeyPairSync("ed25519");
    const forged = sign(null, Buffer.from(GOLDEN_CANONICAL), other.privateKey).toString("base64");
    expect(evaluate(signedInfo({ dpSignature: forged }))).toEqual({ ok: false, reason: "bad-signature" });
  });

  it("refuses a garbled signature without throwing", () => {
    expect(evaluate(signedInfo({ dpSignature: "!!not base64!!" }))).toEqual({ ok: false, reason: "bad-signature" });
  });

  it("downgrade refused: an older or equal version, even validly signed, is not an update", () => {
    expect(evaluate(signedInfo(), { currentVersion: "1.2.0" })).toEqual({ ok: false, reason: "not-newer" });
    expect(evaluate(signedInfo(), { currentVersion: "2.0.0" })).toEqual({ ok: false, reason: "not-newer" });
  });

  it("no auto-update to an unreviewed channel", () => {
    expect(evaluate(signedInfo({ dpChannel: "BETA" }))).toEqual({ ok: false, reason: "wrong-channel" });
    expect(evaluate(signedInfo({ dpChannel: "INTERNAL" }), { pinned: false })).toEqual({ ok: false, reason: "wrong-channel" });
  });

  it("a pre-release version is never taken from the stable feed", () => {
    expect(evaluate(signedInfo({ version: "1.3.0-beta.1" }))).toEqual({ ok: false, reason: "prerelease" });
  });

  it("refuses a plain-http feed that is not loopback", () => {
    expect(evaluate(signedInfo(), { feedUrl: "http://evil.example/feed" })).toEqual({ ok: false, reason: "insecure-feed" });
    expect(isSecureFeedUrl("http://localhost:4000/api/x")).toBe(true);
    expect(isSecureFeedUrl("not a url")).toBe(false);
  });

  it("refuses malformed manifests: traversal, scheme, missing digest, bad version", () => {
    expect(evaluate(signedInfo({ files: [{ url: "../evil.exe", size: 5 }], path: "../evil.exe" }))).toEqual({ ok: false, reason: "malformed-manifest" });
    expect(evaluate(signedInfo({ files: [{ url: "https://x/y.exe", size: 5 }], path: "https://x/y.exe" }))).toEqual({ ok: false, reason: "malformed-manifest" });
    expect(evaluate(signedInfo({ sha512: "" }))).toEqual({ ok: false, reason: "malformed-manifest" });
    expect(evaluate(signedInfo({ version: "latest" }))).toEqual({ ok: false, reason: "malformed-manifest" });
    expect(evaluate(signedInfo({ files: undefined }))).toEqual({ ok: false, reason: "malformed-manifest" });
  });

  it("existing installers (no key pinned) keep working against the current feed", () => {
    const { dpSignature: _s, dpSignatureVersion: _v, dpChannel: _c, ...legacy } = signedInfo();
    expect(evaluate(legacy, { pinned: false })).toEqual({ ok: true, signatureEnforced: false });
  });

  it("semver ordering", () => {
    expect(compareSemver("1.10.0", "1.9.9")).toBeGreaterThan(0);
    expect(compareSemver("1.0.0", "1.0.0-rc.1")).toBeGreaterThan(0);
    expect(compareSemver("x", "1.0.0")).toBeNull();
  });

  it("pinned key must be Ed25519", () => {
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "pem" }).toString();
    expect(() => loadPinnedPublicKey(rsa)).toThrow();
    expect(loadPinnedPublicKey("  ")).toBeNull();
  });
});
