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
 * DP-MASTER WP-14.S4: clearance of equipment and access for a leaver or mover, against a real
 * database with real guards over HTTP. Hand-calculated expectations:
 *
 *   - a leaver holding 2 assets (one already returned) and 3 access requests (REQUESTED,
 *     PROVISIONED, REVOKED) gets 3 items: 1 asset and 2 access; a later 4th item arrives on the
 *     next open and nothing is duplicated
 *   - an item is cleared only when its source says so; a waiver needs HR/admin and a reason
 *   - the case completes only with every item cleared or waived, once
 *   - a terminated employee's token stops working at once (WP-08.S0 behaviour)
 */
describeWithDatabase()('Clearance (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let hr: HttpActor;
  let hr2: HttpActor; // also leaves in one test
  let mgr: HttpActor; // reads, cannot waive
  let lowhr: HttpActor; // holds the waive key but only at SELF level
  let leaver: HttpActor;
  let gone: HttpActor; // is terminated through the real route
  let peer: HttpActor;
  let outsider: HttpActor;
  let resourceId: string;
  const emp: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 6);

  const call = (
    actor: HttpActor,
    method: 'get' | 'post',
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
  const M = SecurityPrivilege.MANAGE;
  const P = SecurityPrivilege.APPROVE;
  const D = SecurityPrivilege.DELETE;
  const T = SecurityAccessLevel.TENANT;
  const O = SecurityAccessLevel.ORGANIZATION;
  const S = SecurityAccessLevel.SELF;
  type Grant = Array<[string, SecurityPrivilege[], SecurityAccessLevel]>;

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
    fixtures = new DbFixtures(prisma, 'wpcl');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wpcl');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unit = await fixtures.createBusinessUnit(tenantId, org);

    const hrKeys = [
      'clearance.read',
      'clearance.manage',
      'clearance.waive',
      'employees.terminate',
    ];
    const hrGrants: Grant = [
      [ENTITY_KEYS.CLEARANCE, [R, M, P], O],
      [ENTITY_KEYS.EMPLOYEES, [D], T],
    ];
    hr = await mk('hr', unit, T, hrKeys, hrGrants);
    hr2 = await mk('hrb', unit, T, hrKeys, hrGrants);
    mgr = await mk(
      'mgr',
      unit,
      T,
      ['clearance.read'],
      [
        [
          ENTITY_KEYS.CLEARANCE,
          [R],
          SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
        ],
      ],
    );
    lowhr = await mk(
      'lowhr',
      unit,
      T,
      ['clearance.read', 'clearance.waive'],
      [
        [ENTITY_KEYS.CLEARANCE, [R], T],
        [ENTITY_KEYS.CLEARANCE, [P], S],
      ],
    );
    leaver = await mk(
      'leaver',
      unit,
      S,
      ['clearance.read'],
      [[ENTITY_KEYS.CLEARANCE, [R], S]],
    );
    gone = await mk(
      'gone',
      unit,
      S,
      ['clearance.read'],
      [[ENTITY_KEYS.CLEARANCE, [R], S]],
    );
    peer = await mk(
      'peer',
      unit,
      S,
      ['clearance.read'],
      [[ENTITY_KEYS.CLEARANCE, [R], S]],
    );

    const other = await fixtures.createTenant('wpclx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    outsider = await mk('outsider', unitX, T, hrKeys, hrGrants, other.id);

    resourceId = (
      await prisma.accessResource.create({
        data: { tenantId, key: `CL-${suffix}`, name: 'Payroll system' },
        select: { id: true },
      })
    ).id;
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
      await attempt('cases', () =>
        prisma.clearanceCase.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('access events', () =>
        prisma.accessRequestEvent.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('access requests', () =>
        prisma.accessRequest.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('resources', () =>
        prisma.accessResource.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('assignments', () =>
        prisma.workAssetAssignment.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('assets', () =>
        prisma.workAsset.deleteMany({ where: { tenantId: tenants } }),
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

  const holds = async (employeeId: string, name: string, ended = false) => {
    const asset = await prisma.workAsset.create({
      data: { tenantId, key: `${name}-${suffix}`, name },
      select: { id: true },
    });
    return prisma.workAssetAssignment.create({
      data: {
        tenantId,
        assetId: asset.id,
        assigneeKind: 'EMPLOYEE',
        assigneeId: employeeId,
        startsAt: new Date('2026-01-01T00:00:00Z'),
        endsAt: ended ? new Date('2026-06-01T00:00:00Z') : null,
      },
      select: { id: true },
    });
  };
  const access = (
    employeeId: string,
    status: 'REQUESTED' | 'PROVISIONED' | 'REVOKED' | 'REVOKE_PENDING',
    resource = resourceId,
  ) =>
    prisma.accessRequest.create({
      data: {
        tenantId,
        resourceId: resource,
        employeeId,
        requestedById: randomUUID(),
        justification: 'Needed for the job.',
        status,
      },
      select: { id: true },
    });
  const open = (by: HttpActor, employeeId: string, over: object = {}) =>
    call(by, 'post', '/clearance/open', {
      employeeId,
      kind: 'TERMINATION',
      effectiveOn: '2026-12-31',
      ...over,
    });
  const labels = (body: any, state?: string) =>
    body.items
      .filter((i: any) => !state || i.state === state)
      .map((i: Record<string, unknown>) => i.label)
      .sort();

  describe('opening a case', () => {
    let caseId: string;
    let secondAccess: string;

    it('lists what the person still holds and can reach, once per separation event', async () => {
      await holds(emp.leaver, 'Laptop');
      await holds(emp.leaver, 'Old phone', true);
      await access(emp.leaver, 'REQUESTED');
      secondAccess = (
        await access(
          emp.leaver,
          'PROVISIONED',
          (
            await prisma.accessResource.create({
              data: { tenantId, key: `CL2-${suffix}`, name: 'Shared drive' },
              select: { id: true },
            })
          ).id,
        )
      ).id;
      await access(
        emp.leaver,
        'REVOKED',
        (
          await prisma.accessResource.create({
            data: { tenantId, key: `CL3-${suffix}`, name: 'Old VPN' },
            select: { id: true },
          })
        ).id,
      );
      const made = await open(hr, emp.leaver);
      expect(made.status).toBe(201);
      caseId = made.body.id;
      expect(made.body).toMatchObject({
        status: 'OPEN',
        kind: 'TERMINATION',
        openItems: 3,
        ready: false,
        forMe: false,
      });
      expect(labels(made.body)).toEqual([
        `Laptop (Laptop-${suffix})`,
        'Payroll system',
        'Shared drive',
      ]);
      expect(
        made.body.items.filter(
          (i: Record<string, unknown>) => i.kind === 'ASSET',
        ),
      ).toHaveLength(1);
      expect(JSON.stringify(made.body)).not.toContain(emp.leaver);

      const again = await open(hr, emp.leaver);
      expect(again.body.id).toBe(caseId);
      expect(again.body.items).toHaveLength(3);
      expect(
        await prisma.clearanceCase.count({
          where: { tenantId, employeeId: emp.leaver },
        }),
      ).toBe(1);
      const other = await open(hr, emp.leaver, { kind: 'TRANSFER' });
      expect(other.body.id).not.toBe(caseId);
      const later = await open(hr, emp.leaver, { effectiveOn: '2027-01-15' });
      expect(later.body.id).not.toBe(caseId);
    });

    it('adds only what appeared since, and never twice', async () => {
      await holds(emp.leaver, 'Badge');
      const grown = await open(hr, emp.leaver);
      expect(grown.body.id).toBe(caseId);
      expect(grown.body.items).toHaveLength(4);
      expect((await open(hr, emp.leaver)).body.items).toHaveLength(4);
      const audit = await prisma.auditLog.findMany({
        where: { tenantId, entityId: caseId },
        select: { action: true },
      });
      expect(audit.map((a) => a.action).sort()).toEqual([
        'CLEARANCE_ITEMS_ADDED',
        'CLEARANCE_OPENED',
      ]);
    });

    it('mirrors the source: an item clears when the assignment ends or the access is revoked, not before', async () => {
      const before = await call(hr, 'get', `/clearance/${caseId}`);
      expect(
        before.body.items.every(
          (i: Record<string, unknown>) => i.state === 'OPEN',
        ),
      ).toBe(true);
      await prisma.workAssetAssignment.updateMany({
        where: { tenantId, assigneeId: emp.leaver, endsAt: null },
        data: { endsAt: new Date() },
      });
      await prisma.accessRequest.update({
        where: { id: secondAccess },
        data: { status: 'REVOKED' },
      });
      const now = await call(hr, 'get', `/clearance/${caseId}`);
      expect(labels(now.body, 'CLEARED')).toEqual(
        [
          `Badge (Badge-${suffix})`,
          `Laptop (Laptop-${suffix})`,
          'Shared drive',
        ].sort(),
      );
      expect(labels(now.body, 'OPEN')).toEqual(['Payroll system']);
      expect(now.body).toMatchObject({ openItems: 1, ready: false });
    });

    it('refuses to complete while an item is open, naming it', async () => {
      const refused = await call(hr, 'post', `/clearance/${caseId}/complete`);
      expect(refused.status).toBe(409);
      expect(code(refused.body)).toBe('CLEARANCE_INCOMPLETE');
      expect(JSON.stringify(refused.body)).toContain('Payroll system');
      expect(
        (
          await prisma.clearanceCase.findUniqueOrThrow({
            where: { id: caseId },
          })
        ).status,
      ).toBe('OPEN');
    });

    it('a waiver needs HR or an administrator and a reason; then the case completes once', async () => {
      const item = (
        await call(hr, 'get', `/clearance/${caseId}`)
      ).body.items.find((i: Record<string, unknown>) => i.state === 'OPEN');
      const url = `/clearance/${caseId}/items/${item.id}/waive`;
      expect((await call(hr, 'post', url, { reason: 'short' })).status).toBe(
        400,
      );
      expect(
        (
          await call(hr, 'post', url, {
            reason: 'long enough reason',
            status: 'CLEARED',
          })
        ).status,
      ).toBe(400);
      expect(
        (await call(mgr, 'post', url, { reason: 'The manager says so' }))
          .status,
      ).toBe(403);
      expect(
        (
          await call(lowhr, 'post', url, {
            reason: 'Holds the key, not the reach',
          })
        ).status,
      ).toBe(403);
      expect(
        (await call(leaver, 'post', url, { reason: 'I want to keep it' }))
          .status,
      ).toBe(403);
      expect(
        (await call(outsider, 'post', url, { reason: 'Another tenant tries' }))
          .status,
      ).toBe(404);
      expect(
        (await call(peer, 'post', url, { reason: 'An unrelated colleague' }))
          .status,
      ).toBe(403);

      const waived = await call(hr, 'post', url, {
        reason: '  Access is shared with the successor  ',
      });
      expect(waived.status).toBe(201);
      expect(waived.body).toMatchObject({ openItems: 0, ready: true });
      expect(
        waived.body.items.find(
          (i: Record<string, unknown>) => i.id === item.id,
        ),
      ).toMatchObject({
        state: 'WAIVED',
        waiver: { reason: 'Access is shared with the successor' },
      });
      expect(
        waived.body.items.find((i: Record<string, unknown>) => i.id === item.id)
          .waiver.byName,
      ).toBeTruthy();
      const twice = await call(hr, 'post', url, {
        reason: 'Waiving it a second time',
      });
      expect(twice.status).toBe(409);
      expect(code(twice.body)).toBe('CLEARANCE_ITEM_ALREADY_WAIVED');
      expect(
        await prisma.auditLog.count({
          where: {
            tenantId,
            entityId: item.id,
            action: 'CLEARANCE_ITEM_WAIVED',
          },
        }),
      ).toBe(1);

      expect(
        (await call(mgr, 'post', `/clearance/${caseId}/complete`)).status,
      ).toBe(403);
      const done = await call(hr, 'post', `/clearance/${caseId}/complete`);
      expect(done.status).toBe(201);
      expect(done.body.status).toBe('COMPLETE');
      expect(done.body.completedAt).toBeTruthy();
      const again = await call(hr, 'post', `/clearance/${caseId}/complete`);
      expect(again.body.status).toBe('COMPLETE');
      expect(
        await prisma.auditLog.count({
          where: { tenantId, entityId: caseId, action: 'CLEARANCE_COMPLETED' },
        }),
      ).toBe(1);
      const late = await call(
        hr,
        'post',
        `/clearance/${caseId}/items/${item.id}/waive`,
        {
          reason: 'Too late to change anything',
        },
      );
      expect(late.status).toBe(409);
    });

    it('the person concerned reads their own case and nothing else', async () => {
      const own = await call(leaver, 'get', `/clearance/${caseId}`);
      expect(own.status).toBe(200);
      expect(own.body.forMe).toBe(true);
      expect(own.body.can).toEqual({ waive: false, complete: false });
      const list = await call(leaver, 'get', '/clearance');
      expect(
        list.body.items.every((c: Record<string, unknown>) => c.forMe),
      ).toBe(true);
      expect((await call(peer, 'get', `/clearance/${caseId}`)).status).toBe(
        404,
      );
      expect((await call(peer, 'get', '/clearance')).body.total).toBe(0);
      expect((await call(outsider, 'get', `/clearance/${caseId}`)).status).toBe(
        404,
      );
      expect(
        (
          await call(leaver, 'post', '/clearance/open', {
            employeeId: emp.leaver,
            kind: 'TERMINATION',
            effectiveOn: '2026-12-31',
          })
        ).status,
      ).toBe(403);
      const latest = await call(
        mgr,
        'get',
        `/clearance/by-employee/${emp.leaver}`,
      );
      expect(latest.status).toBe(200);
      expect(
        (await call(hr, 'get', `/clearance/by-employee/${emp.peer}`)).status,
      ).toBe(404);
      const completed = await call(hr, 'get', '/clearance?status=COMPLETE');
      expect(
        completed.body.items.map((c: Record<string, unknown>) => c.id),
      ).toContain(caseId);
      expect(
        (await call(hr, 'get', '/clearance?status=OPEN')).body.items.map(
          (c: Record<string, unknown>) => c.id,
        ),
      ).not.toContain(caseId);
    });
  });

  describe('safeguards', () => {
    it('nobody waives their own clearance, even HR', async () => {
      await holds(emp.hrb, 'HR laptop');
      const made = await open(hr, emp.hrb);
      expect(made.status).toBe(201);
      const item = made.body.items[0];
      const own = await call(
        hr2,
        'post',
        `/clearance/${made.body.id}/items/${item.id}/waive`,
        {
          reason: 'I would like to keep it',
        },
      );
      expect(own.status).toBe(403);
      expect(made.body.can.waive).toBe(true);
      expect(
        (await call(hr2, 'get', `/clearance/${made.body.id}`)).body.can.waive,
      ).toBe(false);
      const ok = await call(
        hr,
        'post',
        `/clearance/${made.body.id}/items/${item.id}/waive`,
        {
          reason: 'Written off by the finance team',
        },
      );
      expect(ok.status).toBe(201);
    });

    it('rejects mass assignment, bad dates, non-uuids and people from another tenant', async () => {
      expect((await open(hr, emp.peer, { status: 'COMPLETE' })).status).toBe(
        400,
      );
      expect((await open(hr, emp.peer, { items: [] })).status).toBe(400);
      expect(
        (await open(hr, emp.peer, { effectiveOn: 'next week' })).status,
      ).toBe(400);
      expect((await open(hr, emp.peer, { kind: 'RETIREMENT' })).status).toBe(
        400,
      );
      expect((await open(hr, 'not-a-uuid')).status).toBe(400);
      expect((await open(hr, randomUUID())).status).toBe(404);
      expect((await open(outsider, emp.peer)).status).toBe(404);
      expect((await call(hr, 'get', '/clearance/not-a-uuid')).status).toBe(400);
    });

    it('an empty case is ready at once and completes', async () => {
      const made = await open(hr, emp.peer);
      expect(made.body).toMatchObject({ openItems: 0, ready: true, items: [] });
      expect(
        (await call(hr, 'post', `/clearance/${made.body.id}/complete`)).body
          .status,
      ).toBe('COMPLETE');
    });
  });

  describe('a terminated employee', () => {
    it('keeps no access: the token stops working the moment they are terminated, and clearance picks them up', async () => {
      await holds(emp.gone, 'Gone laptop');
      expect((await call(gone, 'get', '/clearance')).status).toBe(200);
      const ended = await call(hr, 'post', `/employees/${emp.gone}/terminate`, {
        terminationDate: new Date().toISOString().slice(0, 10),
      });
      expect(ended.status).toBe(201);
      expect((await call(gone, 'get', '/clearance')).status).toBe(401);
      const waiting = await call(hr, 'get', '/clearance/pending');
      expect(waiting.status).toBe(200);
      expect(
        waiting.body.items.map((p: Record<string, unknown>) => p.employeeId),
      ).toContain(emp.gone);
      expect(JSON.stringify(waiting.body)).not.toContain('"userId"');
      const made = await open(hr, emp.gone);
      expect(labels(made.body)).toEqual([
        `Gone laptop (Gone laptop-${suffix})`,
      ]);
      const after = await call(hr, 'get', '/clearance/pending');
      expect(
        after.body.items.map((p: Record<string, unknown>) => p.employeeId),
      ).not.toContain(emp.gone);
      expect((await call(peer, 'get', '/clearance/pending')).status).toBe(403);
      expect(
        (await call(outsider, 'get', '/clearance/pending')).body.items,
      ).toEqual([]);
    });
  });
});
