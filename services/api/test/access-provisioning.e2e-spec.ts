/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument -- supertest response bodies are untyped JSON */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SecurityAccessLevel, SecurityPrivilege } from '@prisma/client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import { ENTITY_KEYS } from '../src/common/constants/rbac-matrix';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { AccessProvisioningRegistry } from '../src/modules/work-items/access-provisioning.providers';
import { signCallback } from '../src/modules/work-items/access-provisioning.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { scopedActor } from './helpers/scoped-actors';

/**
 * DP-MASTER WP-14.S6: the provisioning adapter contract, with the manual provider and the
 * mock only. Real database, real guards, real HTTP. Hand-calculated expectations:
 *
 *   - script [CONFIRMED]: one attempt, request PROVISIONED by the adapter (no person), the
 *     provider applied the change once
 *   - script [LOST_RESPONSE, CONFIRMED]: try 1 applies the change but the answer is lost, so
 *     the attempt is UNCERTAIN and the request stays PROVISION_PENDING; try 2 reuses the same
 *     idempotency key, the provider does NOT apply it again (applied once in all) and the
 *     request becomes PROVISIONED
 *   - script [UNCERTAIN, FAILED, CONFIRMED]: three tries, 3 attempts, request still pending
 *     after the first two, PROVISIONED after the third
 *   - a signed callback settles an attempt once: replay 409, forged or stale or revoked 401,
 *     another tenant's credential 401, a changed field 401
 */
describeWithDatabase()('Access provisioning adapters (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let registry: AccessProvisioningRegistry;
  let tenantId: string;
  let otherTenantId: string;
  let hr: HttpActor;
  let req: HttpActor;
  let owner: HttpActor;
  let prov: HttpActor;
  let peer: HttpActor;
  let outsider: HttpActor;
  const emp: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 6);
  let n = 0;

  const call = (
    actor: HttpActor,
    method: 'get' | 'post' | 'patch',
    path: string,
    body?: object,
  ) => {
    const r = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${actor.token}`)
      .set('X-DijiPeople-App', 'web');
    return body ? r.send(body) : r;
  };
  const code = (body: Record<string, unknown>) =>
    (body.code ?? body.errorCode) as string | undefined;

  const R = SecurityPrivilege.READ;
  const C = SecurityPrivilege.CREATE;
  const M = SecurityPrivilege.MANAGE;
  const P = SecurityPrivilege.APPROVE;
  const A = SecurityPrivilege.ASSIGN;
  const T = SecurityAccessLevel.TENANT;
  const O = SecurityAccessLevel.ORGANIZATION;
  const S = SecurityAccessLevel.SELF;
  const ALL = [
    'access-requests.read',
    'access-requests.request',
    'access-requests.approve',
    'access-requests.provision',
  ];
  type Grant = Array<[string, SecurityPrivilege[], SecurityAccessLevel]>;
  const EVERYONE: Grant = [[ENTITY_KEYS.ACCESS_REQUESTS, [R, C, P, A], S]];
  const WIDE: Grant = [[ENTITY_KEYS.ACCESS_REQUESTS, [R, C, M, P, A], O]];

  const mk = async (
    label: string,
    unit: string,
    level: SecurityAccessLevel,
    keys: string[],
    grants: Grant,
    forTenant = tenantId,
  ) => {
    const made = await scopedActor(prisma, actors, {
      tenantId: forTenant,
      unit,
      label,
      suffix,
      keys,
      level,
      privileges: [SecurityPrivilege.READ],
      employee: {},
    });
    emp[label] = made.employeeId;
    const role = await prisma.role.findFirstOrThrow({
      where: { tenantId: forTenant, key: `sa-${label}-${suffix}` },
      select: { id: true },
    });
    await prisma.rolePrivilege.createMany({
      data: grants.flatMap(([entityKey, privileges, accessLevel]) =>
        privileges.map((privilege) => ({
          tenantId: forTenant,
          roleId: role.id,
          entityKey,
          privilege,
          accessLevel,
        })),
      ),
    });
    return made.actor;
  };

  beforeAll(async () => {
    // The callback is a public write; this run makes more than the production budget of 20.
    process.env.PUBLIC_RATE_LIMIT_WRITE_MAX = '1000';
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
    registry = app.get(AccessProvisioningRegistry);
    fixtures = new DbFixtures(prisma, 'wpap');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wpap');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unit = await fixtures.createBusinessUnit(tenantId, org);
    const keys = [...ALL, 'access-requests.manage'];
    hr = await mk('hr', unit, T, keys, WIDE);
    req = await mk('req', unit, S, ALL, EVERYONE);
    owner = await mk('own', unit, S, ALL, EVERYONE);
    prov = await mk('prov', unit, S, ALL, EVERYONE);
    peer = await mk('peer', unit, S, ALL, EVERYONE);
    const other = await fixtures.createTenant('wpapx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    outsider = await mk('outsider', unitX, T, keys, WIDE, other.id);
  });

  afterAll(async () => {
    const failures: string[] = [];
    const tenants = { in: [tenantId, otherTenantId].filter(Boolean) };
    const attempt = async (what: string, run: () => Promise<unknown>) => {
      try {
        await run();
      } catch (error) {
        failures.push(`${what}: ${String(error)}`);
      }
    };
    try {
      await attempt('callbacks', () =>
        prisma.accessProvisioningCallback.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('credentials', () =>
        prisma.accessProvisioningCredential.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('attempts', () =>
        prisma.accessProvisioningAttempt.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('events', () =>
        prisma.accessRequestEvent.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('requests', () =>
        prisma.accessRequest.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('resources', () =>
        prisma.accessResource.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('employees', () =>
        prisma.employee.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('actors', () => actors.cleanup());
      await attempt('fixtures', () => fixtures.cleanup());
    } finally {
      delete process.env.PUBLIC_RATE_LIMIT_WRITE_MAX;
      await app.close();
    }
    if (failures.length) throw new Error(failures.join('\n'));
  });

  const resource = async (
    over: Record<string, unknown> = {},
  ): Promise<Record<string, any>> => {
    n += 1;
    const made = await call(hr, 'post', '/access-resources', {
      key: `P${n}-${suffix}`,
      name: `System ${n}`,
      ownerEmployeeId: emp.own,
      provisionerEmployeeId: emp.prov,
      providerKey: 'mock',
      providerConfig: { script: ['CONFIRMED'] },
      ...over,
    });
    expect(made.status).toBe(201);
    return made.body;
  };
  const step = (by: HttpActor, id: string, name: string, body: object = {}) =>
    call(by, 'post', `/access-requests/${id}/${name}`, body);
  const why = 'Needed to run the monthly payroll cycle for the team.';
  /** A request taken to PROVISION_PENDING. */
  const pending = async (res: Record<string, any>) => {
    const made = await call(req, 'post', '/access-requests', {
      resourceId: res.id,
      justification: why,
    });
    expect(made.status).toBe(201);
    expect((await step(owner, made.body.id, 'approve')).status).toBe(201);
    expect((await step(prov, made.body.id, 'start-provisioning')).status).toBe(
      201,
    );
    return made.body.id as string;
  };
  const send = (
    by: HttpActor,
    requestId: string,
    operation: 'PROVISION' | 'REVOKE' = 'PROVISION',
  ) =>
    call(by, 'post', '/access-provisioning/attempts', { requestId, operation });
  const row = (id: string) =>
    prisma.accessRequest.findFirstOrThrow({ where: { id } });
  const attemptsOf = (id: string) =>
    prisma.accessProvisioningAttempt.findMany({
      where: { requestId: id },
      orderBy: [{ operation: 'asc' }, { attemptNo: 'asc' }],
    });

  describe('dispatch through the mock provider', () => {
    it('a confirmed attempt settles the request with no person, once', async () => {
      registry.mock.reset();
      const res = await resource();
      const id = await pending(res);
      const sent = await send(prov, id);
      expect(sent.status).toBe(201);
      expect(sent.body.items).toHaveLength(1);
      expect(sent.body.items[0]).toMatchObject({
        operation: 'PROVISION',
        attemptNo: 1,
        status: 'CONFIRMED',
        providerKey: 'mock',
      });
      const after = await row(id);
      expect(after.status).toBe('PROVISIONED');
      expect(after.provisionedById).toBeNull();
      expect(after.confirmationReference).toMatch(/^mock:MOCK-/);
      expect(registry.mock.appliedCount()).toBe(1);
      const events = await prisma.accessRequestEvent.findMany({
        where: { requestId: id },
        orderBy: { createdAt: 'asc' },
      });
      expect(events.map((e) => e.toStatus)).toEqual([
        'REQUESTED',
        'APPROVED',
        'PROVISION_PENDING',
        'PROVISIONED',
      ]);
      expect(events[3].actorUserId).toBeNull();
      expect(
        await prisma.auditLog.count({
          where: {
            tenantId,
            entityId: id,
            action: 'ACCESS_REQUEST_PROVISIONED',
            actorUserId: null,
          },
        }),
      ).toBe(1);
      const detail = await call(req, 'get', `/access-requests/${id}`);
      expect(detail.body.events[3].actorName).toBe('Provisioning provider');
    });

    it('uncertain delivery is never success; a retry reuses the key and applies nothing twice', async () => {
      registry.mock.reset();
      const res = await resource({
        providerConfig: { script: ['LOST_RESPONSE', 'CONFIRMED'] },
      });
      const id = await pending(res);
      const first = await send(prov, id);
      expect(first.status).toBe(201);
      expect(first.body.items[0].status).toBe('UNCERTAIN');
      expect((await row(id)).status).toBe('PROVISION_PENDING');
      expect(registry.mock.appliedCount()).toBe(1);
      const second = await send(prov, id);
      expect(second.status).toBe(201);
      expect(second.body.items.map((a: any) => a.status)).toEqual([
        'UNCERTAIN',
        'CONFIRMED',
      ]);
      expect((await row(id)).status).toBe('PROVISIONED');
      expect(registry.mock.appliedCount()).toBe(1);
      const keys = (
        await prisma.accessProvisioningAttempt.findMany({
          where: { requestId: id },
        })
      ).map((a) => a.idempotencyKey);
      expect(new Set(keys)).toEqual(new Set([`${id}:PROVISION`]));
      expect(keys).toHaveLength(2);
    });

    it('a refusal is recorded on the request and a later try can still succeed', async () => {
      const res = await resource({
        providerConfig: { script: ['UNCERTAIN', 'FAILED', 'CONFIRMED'] },
      });
      const id = await pending(res);
      expect((await send(prov, id)).body.items[0].status).toBe('UNCERTAIN');
      const failed = await send(prov, id);
      expect(failed.body.items.map((a: any) => a.status)).toEqual([
        'UNCERTAIN',
        'FAILED',
      ]);
      const mid = await row(id);
      expect(mid.status).toBe('PROVISION_PENDING');
      expect(mid.failureReason).toBe('The provider refused the change.');
      const done = await send(prov, id);
      expect(done.body.items).toHaveLength(3);
      const end = await row(id);
      expect(end.status).toBe('PROVISIONED');
      expect(end.failureReason).toBeNull();
    });

    it('an attempt still waiting for an answer blocks another', async () => {
      const res = await resource({ providerConfig: { script: ['PENDING'] } });
      const id = await pending(res);
      expect((await send(prov, id)).body.items[0].status).toBe('PENDING');
      const again = await send(prov, id);
      expect(again.status).toBe(409);
      expect(code(again.body)).toBe('ACCESS_ATTEMPT_IN_FLIGHT');
      expect(await attemptsOf(id)).toHaveLength(1);
    });

    it('the manual provider hands the work to a person: the attempt waits and the request does not move', async () => {
      const res = await resource({
        providerKey: 'manual',
        providerConfig: undefined,
      });
      const id = await pending(res);
      const sent = await send(prov, id);
      expect(sent.status).toBe(201);
      expect(sent.body.items[0]).toMatchObject({
        providerKey: 'manual',
        status: 'PENDING',
      });
      expect((await row(id)).status).toBe('PROVISION_PENDING');
      // the existing human confirmation is untouched
      expect(
        (await step(prov, id, 'confirm-provisioned', { reference: 'CHG-1' }))
          .status,
      ).toBe(201);
      expect((await row(id)).provisionedById).not.toBeNull();
    });

    it('removal goes the same way and settles to REVOKED', async () => {
      const res = await resource({ providerConfig: { script: ['CONFIRMED'] } });
      const id = await pending(res);
      expect((await send(prov, id)).status).toBe(201);
      expect(
        (
          await step(owner, id, 'request-revoke', {
            reason: 'The project ended',
          })
        ).status,
      ).toBe(201);
      const wrong = await send(prov, id, 'PROVISION');
      expect(wrong.status).toBe(409);
      const revoked = await send(prov, id, 'REVOKE');
      expect(revoked.status).toBe(201);
      const end = await row(id);
      expect(end.status).toBe('REVOKED');
      expect(end.revokedById).toBeNull();
      expect(
        (await attemptsOf(id)).map((a) => `${a.operation}:${a.status}`),
      ).toEqual(['PROVISION:CONFIRMED', 'REVOKE:CONFIRMED']);
    });

    it('is open only to whoever may provision this request, and invisible to everyone else', async () => {
      const res = await resource({ providerConfig: { script: ['CONFIRMED'] } });
      const id = await pending(res);
      expect((await send(req, id)).status).toBe(403); // the requester
      expect((await send(owner, id)).status).toBe(403); // the decider
      expect((await send(hr, id)).status).toBe(403); // a designated provisioner exists
      expect((await send(peer, id)).status).toBe(404); // cannot see it
      expect((await send(outsider, id)).status).toBe(404); // another tenant
      expect(
        (
          await call(
            peer,
            'get',
            `/access-provisioning/attempts?requestId=${id}`,
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await call(
            outsider,
            'get',
            `/access-provisioning/attempts?requestId=${id}`,
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await call(prov, 'post', '/access-provisioning/attempts', {
            requestId: id,
            operation: 'PROVISION',
            providerKey: 'x',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call(prov, 'post', '/access-provisioning/attempts', {
            requestId: id,
            operation: 'DELETE',
          })
        ).status,
      ).toBe(400);
      expect(await attemptsOf(id)).toHaveLength(0);
      expect((await row(id)).status).toBe('PROVISION_PENDING');
    });
  });

  describe('catalogue provider settings', () => {
    it('accepts only providers this deployment offers and only scripted mock settings', async () => {
      const providers = await call(
        req,
        'get',
        '/access-provisioning/providers',
      );
      expect(providers.body.items.map((p: any) => p.key).sort()).toEqual([
        'manual',
        'mock',
      ]);
      const body = {
        key: `Q-${suffix}`,
        name: 'Q',
        providerKey: 'mock',
        providerConfig: { script: ['CONFIRMED'] },
      };
      expect(
        (
          await call(hr, 'post', '/access-resources', {
            ...body,
            providerKey: 'okta',
          })
        ).body,
      ).toMatchObject({ code: 'ACCESS_PROVIDER_UNKNOWN' });
      expect(
        (
          await call(hr, 'post', '/access-resources', {
            ...body,
            providerKey: 'manual',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call(hr, 'post', '/access-resources', {
            ...body,
            providerConfig: { script: ['EXPLODE'] },
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call(hr, 'post', '/access-resources', {
            ...body,
            providerConfig: { script: ['CONFIRMED'], token: 'secret' },
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call(hr, 'post', '/access-resources', {
            ...body,
            providerConfig: { script: [] },
          })
        ).status,
      ).toBe(400);
      const ok = await call(hr, 'post', '/access-resources', body);
      expect(ok.status).toBe(201);
      expect(ok.body).toMatchObject({
        providerKey: 'mock',
        providerConfig: { script: ['CONFIRMED'] },
      });
      const switched = await call(
        hr,
        'patch',
        `/access-resources/${ok.body.id}`,
        { expectedVersion: 0, providerKey: 'manual' },
      );
      expect(switched.status).toBe(200);
      expect(switched.body).toMatchObject({
        providerKey: 'manual',
        providerConfig: null,
      });
      expect(
        (
          await call(req, 'patch', `/access-resources/${ok.body.id}`, {
            expectedVersion: 1,
            providerKey: 'mock',
          })
        ).status,
      ).toBe(403);
    });
  });

  describe('signed callback', () => {
    const credential = async (providerKey = 'mock', by = hr) => {
      const made = await call(by, 'post', '/access-provisioning/credentials', {
        providerKey,
        label: `Provider ${++n}`,
      });
      expect(made.status).toBe(201);
      return made.body as { id: string; secret: string };
    };
    const hook = (
      cred: { id: string; secret: string },
      attemptId: string,
      over: Record<string, unknown> = {},
      secret = cred.secret,
    ) => {
      const body: Record<string, any> = {
        credentialId: cred.id,
        timestamp: Math.floor(Date.now() / 1000),
        nonce: randomUUID().replace(/-/g, ''),
        attemptId,
        outcome: 'CONFIRMED',
        reference: 'EXT-42',
        ...over,
      };
      body.signature = signCallback(secret, body as any);
      return body;
    };
    const post = (body: object) =>
      request(app.getHttpServer())
        .post('/public/access-provisioning/callback')
        .send(body);
    /** A request with an attempt waiting for an answer. */
    const waiting = async (script = ['PENDING']) => {
      const res = await resource({ providerConfig: { script } });
      const id = await pending(res);
      expect((await send(prov, id)).status).toBe(201);
      const [attempt] = await attemptsOf(id);
      return { id, attemptId: attempt.id };
    };

    it('stores the secret encrypted, shows it once, and keeps it out of lists and audit', async () => {
      const cred = await credential();
      expect(cred.secret).toMatch(/^[0-9a-f]{64}$/);
      const stored = await prisma.accessProvisioningCredential.findFirstOrThrow(
        { where: { id: cred.id } },
      );
      expect(stored.encryptedSecret).not.toContain(cred.secret);
      const listed = await call(hr, 'get', '/access-provisioning/credentials');
      expect(JSON.stringify(listed.body)).not.toContain(cred.secret);
      expect(JSON.stringify(listed.body)).not.toContain(stored.encryptedSecret);
      const audit = await prisma.auditLog.findMany({
        where: { tenantId, entityId: cred.id },
      });
      expect(audit).toHaveLength(1);
      expect(JSON.stringify(audit)).not.toContain(cred.secret);
      expect(
        (
          await call(req, 'post', '/access-provisioning/credentials', {
            providerKey: 'mock',
            label: 'Nope nope',
          })
        ).status,
      ).toBe(403);
      expect(
        (await call(prov, 'get', '/access-provisioning/credentials')).status,
      ).toBe(403);
      expect(
        (
          await call(hr, 'post', '/access-provisioning/credentials', {
            providerKey: 'okta',
            label: 'Nope nope',
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await call(
            outsider,
            'post',
            `/access-provisioning/credentials/${cred.id}/revoke`,
          )
        ).status,
      ).toBe(404);
    });

    it('a good signature settles the attempt and the request; a replay of it is refused', async () => {
      const cred = await credential();
      const { id, attemptId } = await waiting();
      const body = hook(cred, attemptId);
      const first = await post(body);
      expect(first.status).toBe(200);
      expect(first.body).toEqual({ status: 'CONFIRMED', settled: true });
      const after = await row(id);
      expect(after.status).toBe('PROVISIONED');
      expect(after.confirmationReference).toBe('mock:EXT-42');
      expect(after.provisionedById).toBeNull();
      const replay = await post(body);
      expect(replay.status).toBe(409);
      expect(code(replay.body)).toBe('ACCESS_CALLBACK_REPLAY');
      // the same outcome under a fresh nonce changes nothing; a different outcome is refused
      const again = await post(hook(cred, attemptId));
      expect(again.status).toBe(200);
      expect(again.body.settled).toBe(false);
      const flip = await post(
        hook(cred, attemptId, {
          outcome: 'FAILED',
          reason: 'Changed its mind',
        }),
      );
      expect(flip.status).toBe(409);
      expect(code(flip.body)).toBe('ACCESS_ATTEMPT_ALREADY_SETTLED');
      expect((await row(id)).status).toBe('PROVISIONED');
    });

    it('settles an uncertain attempt, and a failure is recorded without moving the request', async () => {
      const cred = await credential();
      const lost = await waiting(['LOST_RESPONSE']);
      expect((await attemptsOf(lost.id))[0].status).toBe('UNCERTAIN');
      expect((await post(hook(cred, lost.attemptId))).status).toBe(200);
      expect((await row(lost.id)).status).toBe('PROVISIONED');
      const bad = await waiting();
      const failed = await post(
        hook(cred, bad.attemptId, {
          outcome: 'FAILED',
          reference: undefined,
          reason: 'Licence pool is empty',
        }),
      );
      expect(failed.status).toBe(200);
      const end = await row(bad.id);
      expect(end.status).toBe('PROVISION_PENDING');
      expect(end.failureReason).toBe('Licence pool is empty');
      expect((await attemptsOf(bad.id))[0].status).toBe('FAILED');
    });

    it('answers every authentication problem with the same 401 and changes nothing', async () => {
      const cred = await credential();
      const { id, attemptId } = await waiting();
      const rejected = async (body: object) => {
        const r = await post(body);
        expect(r.status).toBe(401);
        expect(code(r.body)).toBe('ACCESS_CALLBACK_REJECTED');
      };
      await rejected(hook(cred, attemptId, {}, 'a'.repeat(64))); // wrong secret
      const tampered = hook(cred, attemptId);
      await rejected({ ...tampered, outcome: 'FAILED' }); // a field changed after signing
      await rejected({ ...tampered, reference: 'EXT-43' });
      await rejected(
        hook(cred, attemptId, {
          timestamp: Math.floor(Date.now() / 1000) - 3600,
        }),
      ); // stale
      await rejected(
        hook(cred, attemptId, {
          timestamp: Math.floor(Date.now() / 1000) + 3600,
        }),
      ); // from the future
      await rejected(
        hook({ id: randomUUID(), secret: cred.secret }, attemptId),
      ); // no such credential
      const theirs = await credential('mock', outsider);
      await rejected(hook(theirs, attemptId)); // another tenant's credential
      const revoked = await credential();
      expect(
        (
          await call(
            hr,
            'post',
            `/access-provisioning/credentials/${revoked.id}/revoke`,
          )
        ).status,
      ).toBe(201);
      await rejected(hook(revoked, attemptId));
      await rejected(hook(cred, randomUUID())); // unknown attempt
      expect((await post({ ...hook(cred, attemptId), extra: 1 })).status).toBe(
        400,
      );
      expect((await row(id)).status).toBe('PROVISION_PENDING');
      expect((await attemptsOf(id))[0].status).toBe('PENDING');
      expect(
        await prisma.accessProvisioningCallback.count({ where: { attemptId } }),
      ).toBe(0);
      // and the genuine one still works afterwards
      expect((await post(hook(cred, attemptId))).status).toBe(200);
    });

    it('a credential confirms only its own provider', async () => {
      const cred = await credential('manual');
      const { id, attemptId } = await waiting(); // an attempt of the mock provider
      const r = await post(hook(cred, attemptId));
      expect(r.status).toBe(401);
      expect((await row(id)).status).toBe('PROVISION_PENDING');
    });
  });
});
