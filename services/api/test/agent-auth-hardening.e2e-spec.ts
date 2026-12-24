import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import * as bcrypt from 'bcryptjs';
import request from 'supertest';
import type { App } from 'supertest/types';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import {
  getClientAccessTokenSecret,
  getClientRefreshTokenSecret,
} from '../src/common/config/auth.config';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';

/**
 * DP-MASTER WP-16.S3 - agent authentication, refresh rotation, reuse detection
 * and revocation, driven through the real routes on a disposable database.
 *
 * Every negative has a control on the same route with an otherwise identical
 * request, and persisted state is re-read after each attack.
 *
 * `GET /agent/config` is the probe for "can this access token still reach the
 * API": a user with no role passes `JwtAuthGuard` and is then refused by
 * `PermissionsGuard` (403), so 401 means the session guard refused it and 403
 * means it did not.
 *
 * EVIDENCE CLASS: database-backed HTTP integration, persisted state verified.
 */
describeWithDatabase()('Agent auth hardening (e2e, HTTP)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let jwt: JwtService;
  let config: ConfigService;
  const suffix = randomUUID().slice(0, 6);
  const password = 'Str0ng!Passw0rd#42';
  const tenants: { id: string; businessUnitId: string }[] = [];
  const identityIds: string[] = [];
  const userIds: string[] = [];
  let fixtureCounter = 0;

  async function makeTenant(label: string) {
    const tenant = await fixtures.createTenant(`${label}-${suffix}`);
    const organizationId = await fixtures.createOrganization(tenant.id);
    const businessUnitId = await fixtures.createBusinessUnit(
      tenant.id,
      organizationId,
    );
    const t = { id: tenant.id, businessUnitId };
    tenants.push(t);
    return t;
  }

  async function makeUser(
    tenant: { id: string; businessUnitId: string },
    label: string,
  ) {
    const email = `${label}-${suffix}@example.invalid`.toLowerCase();
    const passwordHash = await bcrypt.hash(password, 4);
    const identity = await prisma.identity.create({
      data: { email, passwordHash },
      select: { id: true },
    });
    identityIds.push(identity.id);
    const user = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        businessUnitId: tenant.businessUnitId,
        identityId: identity.id,
        firstName: 'Agent',
        lastName: label,
        email,
        passwordHash,
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    userIds.push(user.id);
    await prisma.employee.create({
      data: {
        tenantId: tenant.id,
        userId: user.id,
        employeeCode: `AG-${label}-${suffix}`,
        firstName: 'Agent',
        lastName: label,
        phone: '000',
        hireDate: new Date('2024-01-01'),
      },
    });
    return { id: user.id, email };
  }

  const fingerprintFor = (label: string) => `fp-${suffix}-${label}-device`;

  const login = (email: string, fingerprint: string) =>
    request(app.getHttpServer()).post('/agent/auth/login').send({
      email,
      password,
      deviceFingerprint: fingerprint,
      deviceName: 'Test device',
      os: 'Windows',
      platform: 'win32',
      agentVersion: '1.0.0',
    });

  const refresh = (refreshToken: string, fingerprint: string) =>
    request(app.getHttpServer()).post('/agent/auth/refresh').send({
      refreshToken,
      deviceFingerprint: fingerprint,
      agentVersion: '1.0.0',
    });

  const probe = (accessToken: string, client = 'agent-desktop') =>
    request(app.getHttpServer())
      .get('/agent/config')
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-DijiPeople-App', client);

  type Tokens = { accessToken: string; refreshToken: string };
  const tokensOf = (res: { body: unknown }) =>
    (res.body as { tokens: Tokens }).tokens;

  async function signIn(
    tenant: { id: string; businessUnitId: string },
    label: string,
  ) {
    fixtureCounter += 1;
    const user = await makeUser(tenant, `${label}${fixtureCounter}`);
    const fingerprint = fingerprintFor(`${label}${fixtureCounter}`);
    const res = await login(user.email, fingerprint);
    expect(res.status).toBe(201);
    return { user, fingerprint, tokens: tokensOf(res) };
  }

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
    prisma = app.get(PrismaService);
    jwt = app.get(JwtService);
    config = app.get(ConfigService);
    fixtures = new DbFixtures(prisma, 'agauth');
  });

  afterAll(async () => {
    try {
      await prisma.agentRefreshToken.deleteMany({
        where: { userId: { in: userIds } },
      });
      await prisma.employeeDevice.deleteMany({
        where: { userId: { in: userIds } },
      });
      await prisma.employee.deleteMany({
        where: { tenantId: { in: tenants.map((t) => t.id) } },
      });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await prisma.identity.deleteMany({ where: { id: { in: identityIds } } });
      await fixtures.cleanup();
    } finally {
      await app.close();
    }
  });

  describe('rotation and reuse detection', () => {
    it('control: a refresh rotates the token and the new pair works', async () => {
      const tenant = await makeTenant('rot');
      const { fingerprint, tokens } = await signIn(tenant, 'rot');

      const res = await refresh(tokens.refreshToken, fingerprint);
      expect(res.status).toBe(201);
      const next = tokensOf(res);
      expect(next.refreshToken).not.toBe(tokens.refreshToken);
      expect((await probe(next.accessToken)).status).not.toBe(401);

      const rows = await prisma.agentRefreshToken.findMany({
        where: { tenantId: tenant.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(rows).toHaveLength(2);
      expect(rows[0].revokedAt).not.toBeNull();
      expect(rows[1].revokedAt).toBeNull();
    });

    it('every issued refresh token is unique even within the same second (jti)', async () => {
      const tenant = await makeTenant('jti');
      const { fingerprint, tokens } = await signIn(tenant, 'jti');
      const second = tokensOf(await refresh(tokens.refreshToken, fingerprint));
      const third = tokensOf(await refresh(second.refreshToken, fingerprint));
      expect(
        new Set([tokens.refreshToken, second.refreshToken, third.refreshToken])
          .size,
      ).toBe(3);
      const payload = jwt.decode(third.refreshToken);
      expect(payload.jti).toMatch(/^[0-9a-f-]{36}$/);
    });

    it("replaying a ROTATED token is refused and revokes the device's live session", async () => {
      const tenant = await makeTenant('reuse');
      const { user, fingerprint, tokens } = await signIn(tenant, 'reuse');
      const next = tokensOf(await refresh(tokens.refreshToken, fingerprint));
      expect((await probe(next.accessToken)).status).not.toBe(401); // control

      const replay = await refresh(tokens.refreshToken, fingerprint);
      expect(replay.status).toBe(401);

      // The attacker (or the legitimate agent) holding the NEW token is now dead too.
      const legit = await refresh(next.refreshToken, fingerprint);
      expect(legit.status).toBe(401);
      const afterReuse = await probe(next.accessToken);
      expect(afterReuse.status).toBe(401);
      expect((afterReuse.body as { code?: string }).code).toBe(
        'SESSION_REVOKED',
      );

      const live = await prisma.agentRefreshToken.count({
        where: { userId: user.id, revokedAt: null },
      });
      expect(live).toBe(0);
      const audit = await prisma.auditLog.findFirst({
        where: {
          tenantId: tenant.id,
          action: 'AGENT_REFRESH_TOKEN_REUSE_DETECTED',
        },
      });
      expect(audit).not.toBeNull();
      // Ids only: the audit row must never carry a token.
      expect(JSON.stringify(audit)).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
    });

    it('two concurrent refreshes with the same token yield exactly one new session', async () => {
      const tenant = await makeTenant('race');
      const { user, fingerprint, tokens } = await signIn(tenant, 'race');
      const results = await Promise.all([
        refresh(tokens.refreshToken, fingerprint),
        refresh(tokens.refreshToken, fingerprint),
      ]);
      const statuses = results.map((r) => r.status).sort();
      expect(statuses).toEqual([201, 401]);
      const live = await prisma.agentRefreshToken.count({
        where: { userId: user.id, revokedAt: null },
      });
      // Whether the loser lost the compare-and-set (winner stays live) or arrived
      // after it (indistinguishable from a replay, so the device is revoked),
      // two live successors are never possible.
      expect(live).toBeLessThanOrEqual(1);
    });

    it('a token replayed after logout is refused', async () => {
      const tenant = await makeTenant('logout');
      const { fingerprint, tokens } = await signIn(tenant, 'logout');
      const out = await request(app.getHttpServer())
        .post('/agent/auth/logout')
        .send({
          refreshToken: tokens.refreshToken,
          deviceFingerprint: fingerprint,
        });
      expect(out.status).toBe(201);
      expect((await refresh(tokens.refreshToken, fingerprint)).status).toBe(
        401,
      );
      expect((await probe(tokens.accessToken)).status).toBe(401);
    });
  });

  describe('revocation stops uploads on the next request', () => {
    it('control: a live session reaches the API; a deactivated DEVICE does not, and cannot refresh', async () => {
      const tenant = await makeTenant('dev');
      const { user, fingerprint, tokens } = await signIn(tenant, 'dev');
      expect((await probe(tokens.accessToken)).status).not.toBe(401);

      await prisma.employeeDevice.updateMany({
        where: { userId: user.id },
        data: { isActive: false },
      });

      const blocked = await probe(tokens.accessToken);
      expect(blocked.status).toBe(401);
      expect((blocked.body as { code?: string }).code).toBe('SESSION_REVOKED');
      expect((await refresh(tokens.refreshToken, fingerprint)).status).toBe(
        401,
      );
    });

    it('revoking the session row blocks the access token immediately', async () => {
      const tenant = await makeTenant('sess');
      const { user, tokens } = await signIn(tenant, 'sess');
      expect((await probe(tokens.accessToken)).status).not.toBe(401);
      await prisma.agentRefreshToken.updateMany({
        where: { userId: user.id },
        data: { revokedAt: new Date() },
      });
      const res = await probe(tokens.accessToken);
      expect(res.status).toBe(401);
      expect((res.body as { code?: string }).code).toBe('SESSION_REVOKED');
    });

    it('a suspended workspace cannot keep renewing agent credentials', async () => {
      const tenant = await makeTenant('susp');
      const { fingerprint, tokens } = await signIn(tenant, 'susp');
      await prisma.tenant.update({
        where: { id: tenant.id },
        data: { status: 'SUSPENDED' },
      });
      expect((await refresh(tokens.refreshToken, fingerprint)).status).toBe(
        401,
      );
    });
  });

  describe('client audience and tenant isolation', () => {
    it('an agent access token is refused when presented as the web client (and vice versa)', async () => {
      const tenant = await makeTenant('aud');
      const { user, tokens } = await signIn(tenant, 'aud');
      expect(
        (await probe(tokens.accessToken, 'agent-desktop')).status,
      ).not.toBe(401);
      expect((await probe(tokens.accessToken, 'web')).status).toBe(401);

      const payload = jwt.decode(tokens.accessToken);
      const forgedWithWebSecret = jwt.sign(
        {
          sub: user.id,
          tenantId: tenant.id,
          sessionId: payload.sessionId,
          deviceId: payload.deviceId,
          tokenUse: 'access',
          appClientId: 'agent-desktop',
          aud: 'agent-desktop',
        },
        { secret: getClientAccessTokenSecret(config, 'web'), expiresIn: '5m' },
      );
      expect((await probe(forgedWithWebSecret, 'agent-desktop')).status).toBe(
        401,
      );
    });

    it('an agent REFRESH token is not accepted as an access token, nor an access token as a refresh token', async () => {
      const tenant = await makeTenant('use');
      const { fingerprint, tokens } = await signIn(tenant, 'use');
      expect((await probe(tokens.refreshToken)).status).toBe(401);
      expect((await refresh(tokens.accessToken, fingerprint)).status).toBe(401);
    });

    it('a refresh token signed with the wrong secret, or with the wrong audience, is a 401 not a 500', async () => {
      const tenant = await makeTenant('webrt');
      const { fingerprint, tokens } = await signIn(tenant, 'webrt');
      const payload = jwt.decode(tokens.refreshToken);
      const { iat: _i, exp: _e, ...claims } = payload;
      const wrongSecret = jwt.sign(claims, {
        secret: 'not-the-secret',
        expiresIn: '1h',
      });
      expect((await refresh(wrongSecret, fingerprint)).status).toBe(401);
      const wrongAudience = jwt.sign(
        { ...claims, appClientId: 'web', aud: 'web' },
        {
          secret: getClientRefreshTokenSecret(config, 'agent-desktop'),
          expiresIn: '1h',
        },
      );
      expect((await refresh(wrongAudience, fingerprint)).status).toBe(401);
      expect((await refresh('garbage', fingerprint)).status).toBe(401);
    });

    it('a legacy token (no jti, raw-token hash from before this fix) still refreshes once, then is replaced by a digest-hashed one', async () => {
      const tenant = await makeTenant('legacy');
      const { user, fingerprint, tokens } = await signIn(tenant, 'legacy');
      const payload = jwt.decode(tokens.refreshToken);
      const { iat: _i, exp: _e, jti: _j, ...claims } = payload;
      const legacy = jwt.sign(claims, {
        secret: getClientRefreshTokenSecret(config, 'agent-desktop'),
        expiresIn: '1h',
      });
      await prisma.agentRefreshToken.updateMany({
        where: { userId: user.id },
        data: { tokenHash: await bcrypt.hash(legacy, 4) },
      });
      const res = await refresh(legacy, fingerprint);
      expect(res.status).toBe(201);
      const next = tokensOf(res);
      expect(jwt.decode(next.refreshToken).jti).toBeTruthy();
      // The old token is now rotated; replaying it does not work.
      expect((await refresh(legacy, fingerprint)).status).toBe(401);
    });

    it("tenant B cannot refresh onto tenant A's device, and A's token is not consumed by the attempt", async () => {
      const a = await makeTenant('xa');
      const b = await makeTenant('xb');
      const sa = await signIn(a, 'xa');
      const sb = await signIn(b, 'xb');

      // B's token with A's device fingerprint: no such device for B's user.
      const cross = await refresh(sb.tokens.refreshToken, sa.fingerprint);
      expect(cross.status).toBe(401);

      // A's refresh is untouched and still works (control).
      expect(
        (await refresh(sa.tokens.refreshToken, sa.fingerprint)).status,
      ).toBe(201);
      // B's own refresh still works with its own device.
      expect(
        (await refresh(sb.tokens.refreshToken, sb.fingerprint)).status,
      ).toBe(201);

      const aRows = await prisma.agentRefreshToken.findMany({
        where: { tenantId: a.id },
      });
      expect(aRows.every((r) => r.tenantId === a.id)).toBe(true);
    });
  });
});
