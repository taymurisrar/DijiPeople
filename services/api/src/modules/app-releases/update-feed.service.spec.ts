import { ApplicationPlatform, ApplicationReleaseChannel } from '@prisma/client';
import { createPublicKey, verify } from 'node:crypto';
import { UpdateFeedService } from './update-feed.service';
import { canonicalUpdateManifest } from './update-manifest-signature';

/*
 * BUG-0034 — the desktop agent's updater requested `<url>/latest.yml` and
 * nothing served it, so every check 404'd. electron-updater swallows that, which
 * is why a permanently dead feed looked like a transient network blip.
 *
 * These tests pin the two things that make the feed usable rather than merely
 * present: the document is shaped the way electron-updater parses it, and a
 * release it could not verify is never advertised.
 */

function buildService(release: unknown) {
  const prisma = {
    applicationRelease: { findFirst: jest.fn(async () => release) },
  };
  return {
    service: new UpdateFeedService(prisma as never),
    prisma,
  };
}

const release = {
  id: 'release-1',
  // Releases are persisted under the APP_KEYS value by the publisher, not
  // under the cliAlias that appears in the feed URL. BUG-1551.
  appKey: 'AGENT_DESKTOP',
  version: '1.10.0',
  platform: ApplicationPlatform.WINDOWS,
  channel: ApplicationReleaseChannel.STABLE,
  fileName: 'DijiPeople-Agent-Setup-1.10.0.exe',
  fileSizeBytes: 84_215_296,
  checksumSha512: 'Zm9vYmFyc2hhNTEyZGlnZXN0',
  publishedAt: new Date('2026-08-18T09:00:00.000Z'),
  createdAt: new Date('2026-08-17T09:00:00.000Z'),
};

describe('UpdateFeedService', () => {
  it('renders the fields electron-updater reads', async () => {
    const { service } = buildService(release);

    const yml = await service.latestYml(
      'agent-desktop',
      ApplicationPlatform.WINDOWS,
    );

    expect(yml).toContain("version: '1.10.0'");
    expect(yml).toContain("path: 'DijiPeople-Agent-Setup-1.10.0.exe'");
    expect(yml).toContain("sha512: 'Zm9vYmFyc2hhNTEyZGlnZXN0'");
    expect(yml).toContain('size: 84215296');
    expect(yml).toContain("releaseDate: '2026-08-18T09:00:00.000Z'");
    /* The `files:` list is what modern electron-updater actually consumes. */
    expect(yml).toContain('files:');
    expect(yml).toContain("  - url: 'DijiPeople-Agent-Setup-1.10.0.exe'");
  });

  it('quotes the version so YAML cannot reinterpret it', async () => {
    /*
     * The classic trap: unquoted `1.10` parses as the float 1.1 and the agent
     * then compares its own version against a number that lost a digit.
     */
    const { service } = buildService({ ...release, version: '1.10' });

    const yml = await service.latestYml(
      'agent-desktop',
      ApplicationPlatform.WINDOWS,
    );

    expect(yml).toContain("version: '1.10'");
    expect(yml).not.toContain('version: 1.10');
  });

  it('asks only for a publishable stable release', async () => {
    const { service, prisma } = buildService(release);

    await service.latestYml('agent-desktop', ApplicationPlatform.WINDOWS);

    const where = prisma.applicationRelease.findFirst.mock.calls[0][0].where;
    expect(where.channel).toBe(ApplicationReleaseChannel.STABLE);
    expect(where.isActive).toBe(true);
    /*
     * Everything the updater needs to verify the download. A release missing
     * any of these would be downloaded and then refused, and electron-updater
     * retries — so offering it is worse than offering nothing.
     */
    expect(where.checksumSha512).toEqual({ not: null });
    expect(where.fileName).toEqual({ not: null });
    expect(where.fileSizeBytes).toEqual({ not: null });
    expect(where.publishedAt).toEqual({ not: null });
  });

  it('returns null when nothing publishable exists', async () => {
    const { service } = buildService(null);

    await expect(
      service.latestYml('agent-desktop', ApplicationPlatform.WINDOWS),
    ).resolves.toBeNull();
  });

  /*
   * BUG-1551 — the feed 404d even for a published release.
   *
   * electron-updater is pointed at `/api/app-releases/feed/agent-desktop`, the
   * catalogue cliAlias, while the publisher stores `appKey` as `AGENT_DESKTOP`.
   * Both queries filtered on the raw URL segment, so the two never matched.
   *
   * The empty feed is what hid it: with no releases published at all, a correct
   * lookup and a broken one both answer 404, so the mismatch was indistinguish-
   * able from "nothing to serve yet" and would have survived the release that
   * was supposed to prove auto-update worked.
   *
   * These assert the query, not the response, because a mocked findFirst returns
   * its fixture whatever it is asked — which is exactly why the original spec
   * passed over the live defect.
   */
  it('queries the catalogue app key when asked for the URL alias', async () => {
    const { service, prisma } = buildService(release);

    await service.latestYml('agent-desktop', ApplicationPlatform.WINDOWS);

    const where = prisma.applicationRelease.findFirst.mock.calls[0][0].where;
    expect(where.appKey).toBe('AGENT_DESKTOP');
  });

  it('accepts the catalogue key itself as well as the alias', async () => {
    const { service, prisma } = buildService(release);

    await service.latestYml('AGENT_DESKTOP', ApplicationPlatform.WINDOWS);

    const where = prisma.applicationRelease.findFirst.mock.calls[0][0].where;
    expect(where.appKey).toBe('AGENT_DESKTOP');
  });

  it('resolves the alias for the artefact lookup too', async () => {
    // The artefact URL electron-updater derives from the feed goes through the
    // sibling query. A fix to only one half would leave the download 404ing.
    const { service, prisma } = buildService(release);

    await service.findPublishableByFileName(
      'agent-desktop',
      'DijiPeople-Agent-Setup-1.10.0.exe',
    );

    const where = prisma.applicationRelease.findFirst.mock.calls[0][0].where;
    expect(where.appKey).toBe('AGENT_DESKTOP');
  });

  it('serves nothing for an app that is not in the catalogue', async () => {
    const { service, prisma } = buildService(release);

    await expect(
      service.latestYml('not-an-app', ApplicationPlatform.WINDOWS),
    ).resolves.toBeNull();
    await expect(
      service.findPublishableByFileName('not-an-app', 'anything.exe'),
    ).resolves.toBeNull();
    // It must not fall through to an unfiltered query.
    expect(prisma.applicationRelease.findFirst).not.toHaveBeenCalled();
  });
  it('falls back to createdAt when publishedAt is absent', async () => {
    const { service } = buildService({ ...release, publishedAt: null });

    const yml = await service.latestYml(
      'agent-desktop',
      ApplicationPlatform.WINDOWS,
    );

    expect(yml).toContain("releaseDate: '2026-08-17T09:00:00.000Z'");
  });
});

/*
 * WP-16.S5 — signed manifest. TEST-ONLY key (fixed all-0x07 seed); see
 * update-manifest-signature.spec.ts.
 */
const TEST_PRIVATE_KEY_B64 =
  'LS0tLS1CRUdJTiBQUklWQVRFIEtFWS0tLS0tCk1DNENBUUF3QlFZREsyVndCQ0lFSUFjSEJ3Y0hCd2NIQndjSEJ3Y0hCd2NIQndjSEJ3Y0hCd2NIQndjSEJ3Y0gKLS0tLS1FTkQgUFJJVkFURSBLRVktLS0tLQo=';
const TEST_PUBLIC_KEY_PEM =
  '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA6kpsY+KcUgq+9VB7Ey7F+ZVHdq6+vnuSQh7qaRRG0iw=\n-----END PUBLIC KEY-----\n';

function buildSigned(key: string | undefined, rel: unknown = release) {
  const prisma = {
    applicationRelease: { findFirst: jest.fn(async () => rel) },
  };
  const config = { get: jest.fn(() => key) };
  return new UpdateFeedService(prisma as never, config as never);
}

function field(yml: string, name: string): string {
  const line = yml.split('\n').find((l) => l.startsWith(`${name}: `));
  return (line ?? '').slice(name.length + 2).replace(/^'|'$/g, '');
}

describe('UpdateFeedService signed manifest (WP-16.S5)', () => {
  it('signs the manifest with the configured key and the signature verifies', async () => {
    const yml = (await buildSigned(TEST_PRIVATE_KEY_B64).latestYml(
      'agent-desktop',
      ApplicationPlatform.WINDOWS,
    ))!;
    expect(field(yml, 'dpChannel')).toBe('STABLE');
    expect(field(yml, 'dpSignatureVersion')).toBe('dp-update-v1');
    const ok = verify(
      null,
      Buffer.from(
        canonicalUpdateManifest({
          version: '1.10.0',
          sha512: 'Zm9vYmFyc2hhNTEyZGlnZXN0',
          size: 84_215_296,
          fileName: 'DijiPeople-Agent-Setup-1.10.0.exe',
          channel: 'STABLE',
          releaseDate: '2026-08-18T09:00:00.000Z',
        }),
        'utf8',
      ),
      createPublicKey(TEST_PUBLIC_KEY_PEM),
      Buffer.from(field(yml, 'dpSignature'), 'base64'),
    );
    expect(ok).toBe(true);
  });

  it('old-installer compatibility: every legacy key is still present and unchanged when signing is on', async () => {
    const signed = (await buildSigned(TEST_PRIVATE_KEY_B64).latestYml(
      'agent-desktop',
      ApplicationPlatform.WINDOWS,
    ))!;
    const unsigned = (await buildSigned(undefined).latestYml(
      'agent-desktop',
      ApplicationPlatform.WINDOWS,
    ))!;
    const legacy = unsigned.split('\n').filter((l) => !l.startsWith('dp'));
    for (const line of legacy) expect(signed.split('\n')).toContain(line);
    for (const k of ['version', 'path', 'sha512', 'releaseDate', 'files']) {
      expect(unsigned).toContain(`${k}:`);
    }
  });

  it('without a key the feed stays unsigned (no dpSignature) and still serves', async () => {
    const yml = (await buildSigned(undefined).latestYml(
      'agent-desktop',
      ApplicationPlatform.WINDOWS,
    ))!;
    expect(yml).not.toContain('dpSignature');
    expect(yml).toContain("dpChannel: 'STABLE'");
  });

  it('a malformed key never throws into the request and never produces a signature', async () => {
    const yml = (await buildSigned('garbage').latestYml(
      'agent-desktop',
      ApplicationPlatform.WINDOWS,
    ))!;
    expect(yml).toContain("version: '1.10.0'");
    expect(yml).not.toContain('dpSignature');
  });

  it('only STABLE, active, published, checksummed releases are ever queried (no unreviewed channel)', async () => {
    const prisma = {
      applicationRelease: { findFirst: jest.fn(async () => release) },
    };
    const service = new UpdateFeedService(prisma as never);
    await service.latestYml('agent-desktop', ApplicationPlatform.WINDOWS);
    await service.findPublishableByFileName('agent-desktop', 'x.exe');
    for (const call of prisma.applicationRelease.findFirst.mock.calls) {
      const where = (call as unknown as [{ where: Record<string, unknown> }])[0]
        .where;
      expect(where.channel).toBe(ApplicationReleaseChannel.STABLE);
      expect(where.isActive).toBe(true);
      expect(where.publishedAt).toEqual({ not: null });
      expect(where.checksumSha512).toEqual({ not: null });
    }
  });
});
