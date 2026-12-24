import { createPublicKey, verify } from 'node:crypto';
import {
  canonicalUpdateManifest,
  loadUpdateSigningKey,
  signUpdateManifest,
} from './update-manifest-signature';

/*
 * WP-16.S5. The desktop agent re-implements `canonicalUpdateManifest` in
 * apps/agent-desktop/src/main/update-verifier.ts (the two workspaces share no
 * package). Both specs pin the SAME golden vector: if either side changes its
 * layout, its own test fails before an installed agent starts refusing every
 * update.
 *
 * TEST-ONLY KEY: a fixed all-0x07 seed. It protects nothing and must never be
 * configured anywhere.
 */
const TEST_PRIVATE_KEY_PEM =
  '-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIAcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcH\n-----END PRIVATE KEY-----\n';
const TEST_PUBLIC_KEY_PEM =
  '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA6kpsY+KcUgq+9VB7Ey7F+ZVHdq6+vnuSQh7qaRRG0iw=\n-----END PUBLIC KEY-----\n';

const GOLDEN = {
  fields: {
    version: '1.2.0',
    sha512: 'c2hhNTEy',
    size: 84215296,
    fileName: 'DijiPeople-Agent-Setup-1.2.0.exe',
    channel: 'STABLE',
    releaseDate: '2026-12-01T09:00:00.000Z',
  },
  canonical:
    'dp-update-v1\n1.2.0\nc2hhNTEy\n84215296\nDijiPeople-Agent-Setup-1.2.0.exe\nSTABLE\n2026-12-01T09:00:00.000Z',
  signature:
    'mNwPAnvpYSKG3O50CCaeqt0bLrYrcPZL+PDR447L5nLIIB4ALQymUjS0MCKl0KmciRRpes0WZjjY77XyC1skBg==',
};

describe('update manifest signature (WP-16.S5)', () => {
  it('canonical layout is the pinned golden string', () => {
    expect(canonicalUpdateManifest(GOLDEN.fields)).toBe(GOLDEN.canonical);
  });

  it('Ed25519 is deterministic: the golden signature is reproduced exactly', () => {
    const key = loadUpdateSigningKey(TEST_PRIVATE_KEY_PEM)!;
    expect(signUpdateManifest(key, GOLDEN.fields)).toBe(GOLDEN.signature);
  });

  it('the signature verifies under the public key and not after any field changes', () => {
    const key = loadUpdateSigningKey(TEST_PRIVATE_KEY_PEM)!;
    const pub = createPublicKey(TEST_PUBLIC_KEY_PEM);
    const sig = Buffer.from(signUpdateManifest(key, GOLDEN.fields), 'base64');
    const check = (fields: typeof GOLDEN.fields) =>
      verify(
        null,
        Buffer.from(canonicalUpdateManifest(fields), 'utf8'),
        pub,
        sig,
      );
    expect(check(GOLDEN.fields)).toBe(true);
    for (const tweak of [
      { version: '1.2.1' },
      { sha512: 'c2hhNTEz' },
      { size: 1 },
      { fileName: 'evil.exe' },
      { channel: 'BETA' },
      { releaseDate: '2026-12-02T09:00:00.000Z' },
    ]) {
      expect(check({ ...GOLDEN.fields, ...tweak })).toBe(false);
    }
  });

  it('accepts base64-of-PEM and escaped-newline forms; blank means unsigned', () => {
    const b64 = Buffer.from(TEST_PRIVATE_KEY_PEM).toString('base64');
    expect(loadUpdateSigningKey(b64)).not.toBeNull();
    expect(
      loadUpdateSigningKey(TEST_PRIVATE_KEY_PEM.replace(/\n/g, '\\n')),
    ).not.toBeNull();
    expect(loadUpdateSigningKey('   ')).toBeNull();
    expect(loadUpdateSigningKey(undefined)).toBeNull();
  });

  it('rejects a key that is present but not usable, rather than serving unsigned silently', () => {
    expect(() => loadUpdateSigningKey('not-a-key')).toThrow();
  });
});
