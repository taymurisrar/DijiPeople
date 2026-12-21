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
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { scopedActor } from './helpers/scoped-actors';

/**
 * DP-MASTER WP-14.S3: the access catalogue and access requests, against a real database with
 * real guards over HTTP. Hand-calculated expectations:
 *
 *   - the whole lifecycle leaves exactly 6 immutable events (REQUESTED, APPROVED,
 *     PROVISION_PENDING, PROVISIONED, REVOKE_PENDING, REVOKED) and 6 audit rows
 *   - the resource owner decides; HR decides only for an ownerless resource or when the owner
 *     is the person the access is for; nobody decides or provisions their own request, and the
 *     person who decided never provisions it
 *   - PROVISIONED is reachable only through an explicit confirmation from PROVISION_PENDING
 */
describeWithDatabase()('Access catalogue and requests (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let hr: HttpActor; // organisation-wide: keeps the catalogue, decides ownerless, provisions ownerless
  let hr2: HttpActor; // a second wide holder, so the decider is never the provisioner
  let req: HttpActor; // an ordinary employee
  let owner: HttpActor; // owns resource R1
  let prov: HttpActor; // provisions resource R1
  let peer: HttpActor; // unrelated employee
  let outsider: HttpActor; // another tenant, everything granted
  let r1: Record<string, any>; // owned by `owner`, provisioned by `prov`
  let r2: Record<string, any>; // no owner, no provisioner: HR decides, wide holders provision
  const emp: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 6);

  const call = (
    actor: HttpActor,
    method: 'get' | 'post' | 'patch' | 'delete',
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
    fixtures = new DbFixtures(prisma, 'wpac');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wpac');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unit = await fixtures.createBusinessUnit(tenantId, org);
    const keys = [...ALL, 'access-requests.manage'];

    hr = await mk('hr', unit, T, keys, WIDE);
    hr2 = await mk('hrb', unit, T, keys, WIDE);
    req = await mk('req', unit, S, ALL, EVERYONE);
    owner = await mk('own', unit, S, ALL, EVERYONE);
    prov = await mk('prov', unit, S, ALL, EVERYONE);
    peer = await mk('peer', unit, S, ALL, EVERYONE);

    const other = await fixtures.createTenant('wpacx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    outsider = await mk('outsider', unitX, T, keys, WIDE, other.id);

    const one = await call(hr, 'post', '/access-resources', {
      key: `R1-${suffix}`,
      name: 'Payroll system',
      kind: 'APPLICATION',
      ownerEmployeeId: emp.own,
      provisionerEmployeeId: emp.prov,
    });
    expect(one.status).toBe(201);
    r1 = one.body;
    const two = await call(hr, 'post', '/access-resources', {
      key: `R2-${suffix}`,
      name: 'Shared drive',
      kind: 'FOLDER',
    });
    expect(two.status).toBe(201);
    r2 = two.body;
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
      await app.close();
    }
    if (failures.length) throw new Error(failures.join('\n'));
  });

  const why = 'Needed to run the monthly payroll cycle for the team.';
  const ask = async (
    by: HttpActor,
    resource: Record<string, any>,
    over: object = {},
  ) => {
    const made = await call(by, 'post', '/access-requests', {
      resourceId: resource.id,
      justification: why,
      ...over,
    });
    expect(made.status).toBe(201);
    return made.body as Record<string, any>;
  };
  const step = (by: HttpActor, id: string, name: string, body: object = {}) =>
    call(by, 'post', `/access-requests/${id}/${name}`, body);
  /** Close every open request on a resource so the next test starts clean. */
  const sweep = () =>
    prisma.accessRequest.updateMany({
      where: { tenantId },
      data: { status: 'CANCELLED' },
    });

  describe('catalogue', () => {
    it('is kept by manage holders only, and readable by those who can request', async () => {
      expect(
        (
          await call(req, 'post', '/access-resources', {
            key: `X-${suffix}`,
            name: 'Nope',
          })
        ).status,
      ).toBe(403);
      const read = await call(req, 'get', '/access-resources');
      expect(read.status).toBe(200);
      expect(read.body.items.map((i: any) => i.key)).toEqual(
        expect.arrayContaining([`R1-${suffix}`, `R2-${suffix}`]),
      );
      expect(
        read.body.items.find((i: any) => i.key === `R1-${suffix}`),
      ).toMatchObject({
        ownerName: expect.any(String),
        provisionerName: expect.any(String),
      });
      expect(
        (await call(outsider, 'get', `/access-resources/${r1.id}`)).status,
      ).toBe(404);
      expect(
        (await call(outsider, 'get', '/access-resources')).body.items.map(
          (i: any) => i.key,
        ),
      ).not.toContain(`R1-${suffix}`);
    });

    it('refuses a duplicate code, an unknown owner, a bad code and unknown fields', async () => {
      const dup = await call(hr, 'post', '/access-resources', {
        key: `R1-${suffix}`,
        name: 'Again',
      });
      expect(dup.status).toBe(409);
      expect(code(dup.body)).toBe('ACCESS_RESOURCE_KEY_TAKEN');
      const ghost = await call(hr, 'post', '/access-resources', {
        key: `G-${suffix}`,
        name: 'Ghost owner',
        ownerEmployeeId: randomUUID(),
      });
      expect(ghost.status).toBe(400);
      expect(code(ghost.body)).toBe('ACCESS_RESOURCE_PERSON_NOT_FOUND');
      expect(
        (
          await call(hr, 'post', '/access-resources', {
            key: 'bad key!',
            name: 'x',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call(hr, 'post', '/access-resources', {
            key: `M-${suffix}`,
            name: 'x',
            tenantId: otherTenantId,
            archivedAt: '2020-01-01',
          })
        ).status,
      ).toBe(400);
      // someone in another tenant cannot be named as an owner
      const foreign = await prisma.employee.findFirstOrThrow({
        where: { tenantId: otherTenantId },
        select: { id: true },
      });
      expect(
        (
          await call(hr, 'post', '/access-resources', {
            key: `F-${suffix}`,
            name: 'x',
            ownerEmployeeId: foreign.id,
          })
        ).status,
      ).toBe(400);
    });

    it('edits by compare-and-set, clears an owner with null, and archives only when nothing is open', async () => {
      const made = await call(hr, 'post', '/access-resources', {
        key: `E-${suffix}`,
        name: 'Editable',
        ownerEmployeeId: emp.own,
      });
      const id = made.body.id;
      expect(made.body.version).toBe(0);
      const ok = await call(hr, 'patch', `/access-resources/${id}`, {
        expectedVersion: 0,
        name: 'Edited',
        ownerEmployeeId: null,
      });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({
        name: 'Edited',
        ownerEmployeeId: null,
        version: 1,
      });
      const stale = await call(hr, 'patch', `/access-resources/${id}`, {
        expectedVersion: 0,
        name: 'Late',
      });
      expect(stale.status).toBe(409);
      expect(code(stale.body)).toBe('ACCESS_RESOURCE_CHANGED');
      await ask(req, made.body);
      const blocked = await call(hr, 'post', `/access-resources/${id}/archive`);
      expect(blocked.status).toBe(409);
      expect(code(blocked.body)).toBe('ACCESS_RESOURCE_HAS_OPEN_REQUESTS');
      await sweep();
      const done = await call(hr, 'post', `/access-resources/${id}/archive`);
      expect(done.status).toBe(201);
      expect(done.body.archived).toBe(true);
      const gone = await call(req, 'post', '/access-requests', {
        resourceId: id,
        justification: why,
      });
      expect(gone.status).toBe(404);
      expect(
        (
          await call(hr, 'patch', `/access-resources/${id}`, {
            expectedVersion: 2,
            name: 'x',
          })
        ).status,
      ).toBe(409);
      const audit = await prisma.auditLog.findMany({
        where: { tenantId, entityId: id },
        select: { action: true },
      });
      expect(audit.map((a) => a.action).sort()).toEqual([
        'ACCESS_RESOURCE_ARCHIVED',
        'ACCESS_RESOURCE_CREATED',
        'ACCESS_RESOURCE_UPDATED',
      ]);
    });
  });

  describe('lifecycle', () => {
    it('request, approve, provision on confirmation, revoke on confirmation: 6 events and 6 audit rows', async () => {
      const made = await ask(req, r1);
      expect(made).toMatchObject({ status: 'REQUESTED', forMe: true });
      const id = made.id;
      expect(
        (await step(owner, id, 'approve', { note: 'Fine' })).body.status,
      ).toBe('APPROVED');
      expect((await step(prov, id, 'start-provisioning')).body.status).toBe(
        'PROVISION_PENDING',
      );
      const done = await step(prov, id, 'confirm-provisioned', {
        reference: ` CHG-${suffix} `,
      });
      expect(done.status).toBe(201);
      expect(done.body).toMatchObject({
        status: 'PROVISIONED',
        confirmationReference: `CHG-${suffix}`,
      });
      const row = await prisma.accessRequest.findFirstOrThrow({
        where: { id },
      });
      expect(row.provisionedById).toBe(
        (await prisma.employee.findFirstOrThrow({ where: { id: emp.prov } }))
          .userId,
      );
      const rv = await step(hr, id, 'request-revoke', {
        reason: 'Left the project',
      });
      expect(rv.body.status).toBe('REVOKE_PENDING');
      expect(
        (await step(prov, id, 'confirm-revoked', { reference: 'CHG-2' })).body
          .status,
      ).toBe('REVOKED');
      const events = await prisma.accessRequestEvent.findMany({
        where: { tenantId, requestId: id },
        orderBy: { createdAt: 'asc' },
      });
      expect(events.map((e) => e.toStatus)).toEqual([
        'REQUESTED',
        'APPROVED',
        'PROVISION_PENDING',
        'PROVISIONED',
        'REVOKE_PENDING',
        'REVOKED',
      ]);
      expect(events[0].fromStatus).toBeNull();
      expect(events[3].fromStatus).toBe('PROVISION_PENDING');
      const audit = await prisma.auditLog.count({
        where: { tenantId, entityId: id, entityType: 'AccessRequest' },
      });
      expect(audit).toBe(6);
      const detail = await call(req, 'get', `/access-requests/${id}`);
      expect(detail.body.events).toHaveLength(6);
      expect(detail.body.events[0].actorName).toBeTruthy();
      expect(JSON.stringify(detail.body)).not.toContain(emp.req);
      // revoked: the person may ask again
      expect((await ask(req, r1)).status).toBe('REQUESTED');
      await sweep();
    });

    it('never infers provisioning: confirm needs PROVISION_PENDING, start needs APPROVED', async () => {
      const made = await ask(req, r1);
      const early = await step(prov, made.id, 'confirm-provisioned');
      expect(early.status).toBe(409);
      expect(code(early.body)).toBe('ACCESS_REQUEST_STATE_CHANGED');
      expect((await step(prov, made.id, 'start-provisioning')).status).toBe(
        409,
      );
      await step(owner, made.id, 'approve');
      expect((await step(prov, made.id, 'confirm-provisioned')).status).toBe(
        409,
      );
      expect(
        (
          await step(hr, made.id, 'request-revoke', {
            reason: 'not yet granted',
          })
        ).status,
      ).toBe(409);
      expect(
        (await call(req, 'get', `/access-requests/${made.id}`)).body.status,
      ).toBe('APPROVED');
      await sweep();
    });

    it('a failure is recorded visibly, stays pending, and a later confirmation clears it', async () => {
      const made = await ask(req, r1);
      await step(owner, made.id, 'approve');
      await step(prov, made.id, 'start-provisioning');
      const bad = await step(prov, made.id, 'report-failure', {
        reason: 'Directory timed out',
      });
      expect(bad.status).toBe(201);
      expect(bad.body).toMatchObject({
        status: 'PROVISION_PENDING',
        failureReason: 'Directory timed out',
      });
      expect(bad.body.failedAt).toBeTruthy();
      expect((await step(prov, made.id, 'report-failure', {})).status).toBe(
        400,
      );
      const ok = await step(prov, made.id, 'confirm-provisioned');
      expect(ok.body).toMatchObject({
        status: 'PROVISIONED',
        failureReason: null,
        failedAt: null,
      });
      expect(
        (
          await step(prov, made.id, 'report-failure', {
            reason: 'too late now',
          })
        ).status,
      ).toBe(409);
      await sweep();
    });

    it('rejection needs a reason, ends the request, and allows a fresh one', async () => {
      const made = await ask(req, r1);
      expect((await step(owner, made.id, 'reject', {})).status).toBe(400);
      const no = await step(owner, made.id, 'reject', {
        note: 'Not for your role',
      });
      expect(no.body).toMatchObject({
        status: 'REJECTED',
        decisionNote: 'Not for your role',
      });
      expect((await step(prov, made.id, 'start-provisioning')).status).toBe(
        409,
      );
      expect((await ask(req, r1)).status).toBe('REQUESTED');
      await sweep();
    });

    it('the requester or the person it is for may cancel before it is provisioned, nobody else', async () => {
      const made = await ask(req, r1);
      expect((await step(peer, made.id, 'cancel')).status).toBe(404);
      expect((await step(owner, made.id, 'cancel')).status).toBe(403);
      expect(
        (await step(req, made.id, 'cancel', { note: 'changed my mind' })).body
          .status,
      ).toBe('CANCELLED');
      const second = await ask(req, r1);
      await step(owner, second.id, 'approve');
      await step(prov, second.id, 'start-provisioning');
      expect((await step(req, second.id, 'cancel')).status).toBe(409);
      await sweep();
    });
  });

  describe('separation of duties', () => {
    it('nobody decides their own request; HR cannot overrule a named owner', async () => {
      const made = await ask(req, r1);
      expect((await step(req, made.id, 'approve')).status).toBe(403);
      expect((await step(hr, made.id, 'approve')).status).toBe(403);
      expect((await step(peer, made.id, 'approve')).status).toBe(404);
      expect((await step(prov, made.id, 'approve')).status).toBe(403);
      expect(
        (await call(req, 'get', `/access-requests/${made.id}`)).body.can,
      ).toMatchObject({
        approve: false,
        cancel: true,
      });
      await sweep();
    });

    it('when the owner is the person the access is for, HR decides instead', async () => {
      const mine = await ask(owner, r1);
      expect((await step(owner, mine.id, 'approve')).status).toBe(403);
      const hrs = await step(hr, mine.id, 'approve', {
        note: 'Owner cannot self-approve',
      });
      expect(hrs.status).toBe(201);
      expect(hrs.body.status).toBe('APPROVED');
      await sweep();
    });

    it('whoever raised a request never decides it, even as HR for someone else', async () => {
      const made = await call(hr, 'post', '/access-requests', {
        resourceId: r2.id,
        employeeId: emp.peer,
        justification: why,
      });
      expect(made.status).toBe(201);
      expect((await step(hr, made.body.id, 'approve')).status).toBe(403);
      expect((await step(hr2, made.body.id, 'approve')).body.status).toBe(
        'APPROVED',
      );
      await sweep();
    });

    it('an ownerless resource is decided by HR; the decider never provisions it, a second wide holder does', async () => {
      const made = await ask(req, r2);
      expect((await step(owner, made.id, 'approve')).status).toBe(404);
      expect((await step(hr, made.id, 'approve')).body.status).toBe('APPROVED');
      const self = await step(hr, made.id, 'start-provisioning');
      expect(self.status).toBe(403);
      expect((await step(req, made.id, 'start-provisioning')).status).toBe(403);
      expect((await step(hr2, made.id, 'start-provisioning')).body.status).toBe(
        'PROVISION_PENDING',
      );
      expect(
        (await step(hr2, made.id, 'confirm-provisioned')).body.status,
      ).toBe('PROVISIONED');
      await sweep();
    });

    it('a named provisioner is the only one who provisions, and never their own request', async () => {
      const made = await ask(req, r1);
      await step(owner, made.id, 'approve');
      expect((await step(hr, made.id, 'start-provisioning')).status).toBe(403);
      expect((await step(owner, made.id, 'start-provisioning')).status).toBe(
        403,
      );
      const own = await ask(prov, r2);
      await step(hr, own.id, 'approve');
      expect((await step(prov, own.id, 'start-provisioning')).status).toBe(403);
      await sweep();
    });

    it('the person who asked for a removal does not confirm it', async () => {
      const made = await ask(req, r2);
      await step(hr, made.id, 'approve');
      await step(hr2, made.id, 'start-provisioning');
      await step(hr2, made.id, 'confirm-provisioned');
      await step(hr2, made.id, 'request-revoke', { reason: 'Role change' });
      expect((await step(hr2, made.id, 'confirm-revoked')).status).toBe(403);
      // hr decided it, so hr does not provision or confirm either: the step waits for a third person
      expect((await step(hr, made.id, 'confirm-revoked')).status).toBe(403);
      expect(
        (await call(hr, 'get', `/access-requests/${made.id}`)).body.status,
      ).toBe('REVOKE_PENDING');
      await sweep();
    });

    it('revoking is for HR or the owner, never the person whose access it is, and needs a reason', async () => {
      const made = await ask(req, r1);
      await step(owner, made.id, 'approve');
      await step(prov, made.id, 'start-provisioning');
      await step(prov, made.id, 'confirm-provisioned');
      expect(
        (
          await step(req, made.id, 'request-revoke', {
            reason: 'I do not need it',
          })
        ).status,
      ).toBe(403);
      expect((await step(owner, made.id, 'request-revoke', {})).status).toBe(
        400,
      );
      expect(
        (
          await step(owner, made.id, 'request-revoke', {
            reason: 'Owner withdraws',
          })
        ).body.status,
      ).toBe('REVOKE_PENDING');
      await sweep();
    });
  });

  describe('integrity', () => {
    it('one open request per person and resource; two racing approvals give one success', async () => {
      const made = await ask(req, r1);
      const dup = await call(req, 'post', '/access-requests', {
        resourceId: r1.id,
        justification: why,
      });
      expect(dup.status).toBe(409);
      expect(code(dup.body)).toBe('ACCESS_REQUEST_ALREADY_OPEN');
      const race = await Promise.all([
        step(owner, made.id, 'approve'),
        step(owner, made.id, 'approve'),
      ]);
      expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(
        await prisma.accessRequestEvent.count({
          where: { tenantId, requestId: made.id, toStatus: 'APPROVED' },
        }),
      ).toBe(1);
      await sweep();
    });

    it('rejects mass assignment, short justifications and non-uuid ids', async () => {
      for (const extra of [
        { status: 'PROVISIONED' },
        { tenantId: otherTenantId },
        { requestedById: randomUUID() },
        { decidedById: randomUUID() },
      ]) {
        expect(
          (
            await call(req, 'post', '/access-requests', {
              resourceId: r1.id,
              justification: why,
              ...extra,
            })
          ).status,
        ).toBe(400);
      }
      expect(
        (
          await call(req, 'post', '/access-requests', {
            resourceId: r1.id,
            justification: 'too short',
          })
        ).status,
      ).toBe(400);
      expect(
        (await call(req, 'get', '/access-requests/not-a-uuid')).status,
      ).toBe(400);
      const made = await ask(req, r1);
      expect(
        (await step(owner, made.id, 'approve', { status: 'PROVISIONED' }))
          .status,
      ).toBe(400);
      await sweep();
    });
  });

  describe('reach', () => {
    it('an unrelated employee sees nothing; the other tenant cannot touch a thing', async () => {
      const made = await ask(req, r1);
      const seen = await call(peer, 'get', '/access-requests');
      expect(seen.status).toBe(200);
      expect(seen.body.items.map((i: any) => i.id)).not.toContain(made.id);
      expect(
        (await call(peer, 'get', `/access-requests/${made.id}`)).status,
      ).toBe(404);
      for (const name of [
        'approve',
        'cancel',
        'start-provisioning',
        'confirm-provisioned',
      ]) {
        expect((await step(outsider, made.id, name)).status).toBe(404);
      }
      expect(
        (
          await call(outsider, 'post', '/access-requests', {
            resourceId: r1.id,
            justification: why,
          })
        ).status,
      ).toBe(404);
      await sweep();
    });

    it('asking for someone else needs a wide create grant and a person in reach', async () => {
      expect(
        (
          await call(req, 'post', '/access-requests', {
            resourceId: r1.id,
            employeeId: emp.peer,
            justification: why,
          })
        ).status,
      ).toBe(404);
      const made = await call(hr, 'post', '/access-requests', {
        resourceId: r1.id,
        employeeId: emp.peer,
        justification: why,
      });
      expect(made.status).toBe(201);
      expect(made.body.forMe).toBe(false);
      expect(
        (await call(peer, 'get', `/access-requests/${made.body.id}`)).body
          .forMe,
      ).toBe(true);
      // the person it is for may not decide it, and neither may the requester (HR)
      expect((await step(peer, made.body.id, 'approve')).status).toBe(403);
      expect(
        (
          await call(hr, 'post', '/access-requests', {
            resourceId: r1.id,
            employeeId: randomUUID(),
            justification: why,
          })
        ).status,
      ).toBe(404);
      await sweep();
    });

    it('the queues list what waits for the caller', async () => {
      const made = await ask(req, r1);
      const ids = (b: any) => b.items.map((i: any) => i.id);
      expect(
        ids((await call(owner, 'get', '/access-requests?scope=approve')).body),
      ).toContain(made.id);
      expect(
        ids((await call(req, 'get', '/access-requests?scope=approve')).body),
      ).not.toContain(made.id);
      expect(
        ids((await call(hr, 'get', '/access-requests?scope=approve')).body),
      ).not.toContain(made.id);
      expect(
        ids((await call(req, 'get', '/access-requests?scope=mine')).body),
      ).toContain(made.id);
      await step(owner, made.id, 'approve');
      expect(
        ids((await call(prov, 'get', '/access-requests?scope=provision')).body),
      ).toContain(made.id);
      expect(
        ids((await call(hr, 'get', '/access-requests?scope=provision')).body),
      ).not.toContain(made.id);
      expect(
        ids(
          (await call(owner, 'get', '/access-requests?status=APPROVED')).body,
        ),
      ).toContain(made.id);
      await sweep();
    });
  });
});
