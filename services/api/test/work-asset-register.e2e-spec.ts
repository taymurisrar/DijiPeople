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
 * DP-MASTER WP-38.S3 residual: the lightweight reusable asset register and its link to
 * downtime. Real database, real guards, real HTTP. Figures are hand-calculated: the
 * schedule is Monday-Friday 08:00-16:00 UTC (480 minutes a day), so the week of
 * 2026-03-02 has 2,400 minutes of capacity per person before an outage.
 */
describeWithDatabase()('Asset register (e2e)', () => {
  jest.setTimeout(600_000);

  let moduleRef: TestingModule;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let fixtures: DbFixtures;
  let actors: HttpActors;
  let tenantId: string;
  let otherTenantId: string;
  let scheduleId: string;
  let locationId: string;
  let otherLocationId: string;
  let teamId: string;
  let otherTeamId: string;
  let ana: HttpActor; // SELF, unit A: no downtime keys
  let maya: HttpActor; // manager of unit A
  let hana: HttpActor; // TENANT
  let outsider: HttpActor; // another tenant
  const emp: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 6);

  const call = (
    actor: HttpActor,
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${actor.token}`)
      .set('X-DijiPeople-App', 'web');
    return body ? req.send(body) : req;
  };
  const workKeys = ['work-items.read', 'work-items.write'];
  const downtimeKeys = [
    'work-downtime.read',
    'work-downtime.manage',
    'work-assets.read',
    'work-assets.manage',
    'work-assets.assign',
  ];
  const rw = [SecurityPrivilege.READ, SecurityPrivilege.WRITE];
  const at = (day: string, hhmm: string) => `${day}T${hhmm}:00.000Z`;
  const PERIOD = `from=${at('2026-03-02', '00:00')}&to=${at('2026-03-09', '00:00')}`;

  const mk = async (
    label: string,
    unit: string,
    level: SecurityAccessLevel,
    withDowntime: boolean,
    forTenant = tenantId,
  ) => {
    const made = await scopedActor(prisma, actors, {
      tenantId: forTenant,
      unit,
      label,
      suffix,
      keys: withDowntime ? [...workKeys, ...downtimeKeys] : workKeys,
      level,
      privileges: rw,
      employee: {},
    });
    emp[label] = made.employeeId;
    if (withDowntime) {
      const role = await prisma.role.findFirstOrThrow({
        where: { tenantId: forTenant, key: `sa-${label}-${suffix}` },
        select: { id: true },
      });
      await prisma.rolePrivilege.createMany({
        data: [
          ...[SecurityPrivilege.READ, SecurityPrivilege.MANAGE].map(
            (privilege) => ({
              tenantId: forTenant,
              roleId: role.id,
              entityKey: ENTITY_KEYS.WORK_DOWNTIME,
              privilege,
              accessLevel: level,
            }),
          ),
          ...[
            SecurityPrivilege.READ,
            SecurityPrivilege.MANAGE,
            SecurityPrivilege.ASSIGN,
          ].map((privilege) => ({
            tenantId: forTenant,
            roleId: role.id,
            entityKey: ENTITY_KEYS.WORK_ASSETS,
            privilege,
            accessLevel: level,
          })),
        ],
      });
    }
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
    fixtures = new DbFixtures(prisma, 'wasr');
    actors = new HttpActors(app, suffix);
    const tenant = await fixtures.createTenant('wasr');
    tenantId = tenant.id;
    const org = await fixtures.createOrganization(tenantId);
    const unitA = await fixtures.createBusinessUnit(tenantId, org);
    const unitB = await fixtures.createBusinessUnit(tenantId, org, 'other');

    scheduleId = (
      await prisma.workSchedule.create({
        data: {
          tenantId,
          name: `Day shift ${suffix}`,
          timezone: 'UTC',
          weeklyWorkDays: [
            'MONDAY',
            'TUESDAY',
            'WEDNESDAY',
            'THURSDAY',
            'FRIDAY',
          ],
          standardStartTime: '08:00',
          standardEndTime: '16:00',
          isDefault: true,
          isActive: true,
          status: 'ACTIVE',
          days: {
            create: (
              ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'] as const
            ).map((dayOfWeek) => ({
              tenantId,
              dayOfWeek,
              isWorkingDay: true,
              startTime: '08:00',
              endTime: '16:00',
              expectedHours: '8.00',
            })),
          },
        },
        select: { id: true },
      })
    ).id;
    const site = (forTenant: string, name: string) =>
      prisma.location.create({
        data: {
          tenantId: forTenant,
          name,
          city: 'Doha',
          state: 'Doha',
          country: 'QA',
        },
        select: { id: true },
      });
    locationId = (await site(tenantId, `Plant ${suffix}`)).id;
    teamId = (
      await prisma.team.create({
        data: { tenantId, name: `Maint ${suffix}`, key: `maint-${suffix}` },
        select: { id: true },
      })
    ).id;

    ana = await mk('ana', unitA, SecurityAccessLevel.SELF, false);
    await mk('cy', unitB, SecurityAccessLevel.SELF, false);
    maya = await mk('maya', unitA, SecurityAccessLevel.BUSINESS_UNIT, true);
    hana = await mk('hana', unitA, SecurityAccessLevel.TENANT, true);

    const other = await fixtures.createTenant('wasrx');
    otherTenantId = other.id;
    const orgX = await fixtures.createOrganization(other.id);
    const unitX = await fixtures.createBusinessUnit(other.id, orgX);
    otherLocationId = (await site(other.id, `Foreign ${suffix}`)).id;
    otherTeamId = (
      await prisma.team.create({
        data: {
          tenantId: other.id,
          name: `Foreign ${suffix}`,
          key: `fx-${suffix}`,
        },
        select: { id: true },
      })
    ).id;
    outsider = await mk(
      'outsider',
      unitX,
      SecurityAccessLevel.TENANT,
      true,
      other.id,
    );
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
      await attempt('maintenance', () =>
        prisma.workAssetMaintenance.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('assignments', () =>
        prisma.workAssetAssignment.deleteMany({
          where: { tenantId: tenants },
        }),
      );
      await attempt('downtime', () =>
        prisma.workDowntimeEvent.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('assets', () =>
        prisma.workAsset.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('employees', () =>
        prisma.employee.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('teams', () =>
        prisma.team.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('locations', () =>
        prisma.location.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('schedules', () =>
        prisma.workSchedule.deleteMany({ where: { tenantId: tenants } }),
      );
      await attempt('actors', () => actors.cleanup());
      await attempt('fixtures', () => fixtures.cleanup());
    } finally {
      await app.close();
    }
    // A cleanup failure is reported, never swallowed.
    if (failures.length) throw new Error(failures.join('\n'));
  });

  const code = (body: Record<string, unknown>) =>
    (body.code ?? body.errorCode) as string | undefined;
  const newAsset = async (by: HttpActor, key: string, over: object = {}) => {
    const made = await call(by, 'post', '/work-assets', {
      key: `${key}-${suffix}`,
      name: `Asset ${key}`,
      ...over,
    });
    expect(made.status).toBe(201);
    return made.body as Record<string, any>;
  };
  const outage = (over: Record<string, unknown> = {}) => ({
    kind: 'EQUIPMENT_FAILURE',
    reason: 'Hydraulic pump failed',
    scheduleId,
    employeeIds: [emp.ana],
    ...over,
  });

  /* --------------------------------------------------------------- register */

  describe('the register', () => {
    it('keeps the register away from roles without the key', async () => {
      expect((await call(ana, 'get', '/work-assets')).status).toBe(403);
      expect(
        (
          await call(ana, 'post', '/work-assets', {
            key: `X-${suffix}`,
            name: 'Nope',
          })
        ).status,
      ).toBe(403);
    });

    it('creates an asset, audits it, and refuses unknown fields and a bad key', async () => {
      const made = await newAsset(hana, 'REG', {
        category: 'Press',
        locationId,
        ownerEmployeeId: emp.ana,
      });
      expect(made).toMatchObject({
        status: 'ACTIVE',
        category: 'Press',
        locationName: `Plant ${suffix}`,
        ownerName: expect.any(String),
        currentAssignment: null,
      });
      expect(
        await prisma.auditLog.count({
          where: { tenantId, entityId: made.id, action: 'WORK_ASSET_CREATED' },
        }),
      ).toBe(1);
      const withTenant = await call(hana, 'post', '/work-assets', {
        key: `T-${suffix}`,
        name: 'Tenant smuggle',
        tenantId: otherTenantId,
      });
      expect(withTenant.status).toBe(400);
      const withStatus = await call(hana, 'post', '/work-assets', {
        key: `S-${suffix}`,
        name: 'Status smuggle',
        status: 'RETIRED',
      });
      expect(withStatus.status).toBe(400);
      expect(
        (await call(hana, 'post', '/work-assets', { key: 'a b', name: 'Bad' }))
          .status,
      ).toBe(400);
    });

    it('keeps a key unique per tenant: a duplicate is 409, another tenant may reuse it', async () => {
      await newAsset(hana, 'DUP');
      const again = await call(hana, 'post', '/work-assets', {
        key: `DUP-${suffix}`,
        name: 'Second',
      });
      expect(again.status).toBe(409);
      expect(code(again.body)).toBe('WORK_ASSET_KEY_TAKEN');
      const foreign = await call(outsider, 'post', '/work-assets', {
        key: `DUP-${suffix}`,
        name: 'Theirs',
      });
      expect(foreign.status).toBe(201);
    });

    it('refuses a site or an owner from another tenant or outside reach', async () => {
      const badSite = await call(hana, 'post', '/work-assets', {
        key: `BS-${suffix}`,
        name: 'Foreign site',
        locationId: otherLocationId,
      });
      expect(badSite.status).toBe(400);
      expect(code(badSite.body)).toBe('WORK_ASSET_LOCATION_INVALID');
      const badOwner = await call(maya, 'post', '/work-assets', {
        key: `BO-${suffix}`,
        name: 'Out of reach owner',
        ownerEmployeeId: emp.cy,
      });
      expect(badOwner.status).toBe(400);
      expect(code(badOwner.body)).toBe('WORK_ASSET_EMPLOYEE_INVALID');
    });

    it('lists, searches, edits with a compare-and-set, and has no delete', async () => {
      const asset = await newAsset(hana, 'LST', { category: 'Lathe' });
      const found = await call(hana, 'get', `/work-assets?q=lst-${suffix}`);
      expect(found.body.total).toBe(1);
      expect(found.body.items[0].id).toBe(asset.id);
      const byCategory = await call(hana, 'get', '/work-assets?category=Lathe');
      expect(byCategory.body.items.some((a: any) => a.id === asset.id)).toBe(
        true,
      );
      const renamed = await call(hana, 'patch', `/work-assets/${asset.id}`, {
        name: 'Lathe 2',
      });
      expect(renamed.status).toBe(200);
      expect(renamed.body.name).toBe('Lathe 2');
      expect(
        (
          await call(hana, 'patch', `/work-assets/${asset.id}`, {
            key: 'CHANGED',
          })
        ).status,
      ).toBe(400);
      expect(
        (await call(hana, 'patch', `/work-assets/${asset.id}`, {})).status,
      ).toBe(400);
      expect(
        (await call(hana, 'delete', `/work-assets/${asset.id}`)).status,
      ).toBe(404);
    });

    it('hides an asset from another tenant: 404 on every route', async () => {
      const asset = await newAsset(hana, 'XT');
      for (const [method, path, body] of [
        ['get', `/work-assets/${asset.id}`, undefined],
        ['patch', `/work-assets/${asset.id}`, { name: 'Hijack' }],
        ['post', `/work-assets/${asset.id}/retire`, { reason: 'Hijack' }],
        ['get', `/work-assets/${asset.id}/assignments`, undefined],
        [
          'post',
          `/work-assets/${asset.id}/assignments`,
          { assigneeKind: 'LOCATION', assigneeId: otherLocationId },
        ],
        ['get', `/work-assets/${asset.id}/maintenance`, undefined],
        [
          'post',
          `/work-assets/${asset.id}/maintenance`,
          { type: 'INSPECTION', plannedFor: at('2026-03-10', '09:00') },
        ],
      ] as const) {
        const res = await call(outsider, method, path, body);
        expect({ path, status: res.status }).toEqual({ path, status: 404 });
      }
      const list = await call(outsider, 'get', '/work-assets?take=100');
      expect(list.body.items.some((a: any) => a.id === asset.id)).toBe(false);
    });
  });

  /* ------------------------------------------------------------ assignments */

  describe('assignments', () => {
    it('allows one open assignment per asset: two at once land once, one 409', async () => {
      const asset = await newAsset(hana, 'ONE');
      const results = await Promise.all(
        [emp.ana, emp.hana].map((assigneeId) =>
          call(hana, 'post', `/work-assets/${asset.id}/assignments`, {
            assigneeKind: 'EMPLOYEE',
            assigneeId,
          }),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const loser = results.find((r) => r.status === 409)!;
      expect(code(loser.body)).toBe('WORK_ASSET_ASSIGNMENT_OPEN');
      expect(
        await prisma.workAssetAssignment.count({
          where: { tenantId, assetId: asset.id, endsAt: null },
        }),
      ).toBe(1);
    });

    it('refuses another while open, ends once, then allows the next, never overlapping', async () => {
      const asset = await newAsset(hana, 'SEQ');
      const first = await call(
        hana,
        'post',
        `/work-assets/${asset.id}/assignments`,
        {
          assigneeKind: 'TEAM',
          assigneeId: teamId,
          startsAt: at('2026-03-02', '08:00'),
        },
      );
      expect(first.status).toBe(201);
      expect(first.body.assigneeName).toBe(`Maint ${suffix}`);
      const open = await call(
        hana,
        'post',
        `/work-assets/${asset.id}/assignments`,
        { assigneeKind: 'LOCATION', assigneeId: locationId },
      );
      expect(open.status).toBe(409);
      // An end before the start is refused; a proper end lands once.
      expect(
        (
          await call(
            hana,
            'post',
            `/work-assets/${asset.id}/assignments/${first.body.id}/end`,
            { endsAt: at('2026-03-01', '08:00') },
          )
        ).status,
      ).toBe(400);
      const ended = await call(
        hana,
        'post',
        `/work-assets/${asset.id}/assignments/${first.body.id}/end`,
        { endsAt: at('2026-03-06', '08:00') },
      );
      expect(ended.status).toBe(201);
      expect(ended.body.open).toBe(false);
      const again = await call(
        hana,
        'post',
        `/work-assets/${asset.id}/assignments/${first.body.id}/end`,
        {},
      );
      expect(again.status).toBe(409);
      expect(code(again.body)).toBe('WORK_ASSET_ASSIGNMENT_CLOSED');
      // The next may not start before the previous ended.
      const overlap = await call(
        hana,
        'post',
        `/work-assets/${asset.id}/assignments`,
        {
          assigneeKind: 'LOCATION',
          assigneeId: locationId,
          startsAt: at('2026-03-05', '08:00'),
        },
      );
      expect(overlap.status).toBe(400);
      expect(code(overlap.body)).toBe('WORK_ASSET_ASSIGNMENT_OVERLAP');
      const next = await call(
        hana,
        'post',
        `/work-assets/${asset.id}/assignments`,
        {
          assigneeKind: 'LOCATION',
          assigneeId: locationId,
          startsAt: at('2026-03-06', '08:00'),
        },
      );
      expect(next.status).toBe(201);
      const history = await call(
        hana,
        'get',
        `/work-assets/${asset.id}/assignments`,
      );
      expect(history.body.items).toHaveLength(2);
      const one = await call(hana, 'get', `/work-assets/${asset.id}`);
      expect(one.body.currentAssignment.assigneeName).toBe(`Plant ${suffix}`);
    });

    it('refuses a team or site from another tenant and a person out of reach', async () => {
      const asset = await newAsset(hana, 'BAD');
      for (const body of [
        { assigneeKind: 'TEAM', assigneeId: otherTeamId },
        { assigneeKind: 'LOCATION', assigneeId: otherLocationId },
        { assigneeKind: 'EMPLOYEE', assigneeId: randomUUID() },
      ]) {
        const res = await call(
          hana,
          'post',
          `/work-assets/${asset.id}/assignments`,
          body,
        );
        expect({ body, status: res.status }).toEqual({ body, status: 400 });
      }
      // A unit-A manager does not reach a unit-B employee.
      const outOfReach = await call(
        maya,
        'post',
        `/work-assets/${asset.id}/assignments`,
        { assigneeKind: 'EMPLOYEE', assigneeId: emp.cy },
      );
      expect(outOfReach.status).toBe(400);
      expect(code(outOfReach.body)).toBe('WORK_ASSET_EMPLOYEE_INVALID');
    });

    it('names an assigned person only to a caller who reaches them', async () => {
      const asset = await newAsset(hana, 'SCP');
      const made = await call(
        hana,
        'post',
        `/work-assets/${asset.id}/assignments`,
        { assigneeKind: 'EMPLOYEE', assigneeId: emp.cy },
      );
      expect(made.status).toBe(201);
      expect(made.body.assigneeName).toBeTruthy();
      const seen = await call(maya, 'get', `/work-assets/${asset.id}`);
      expect(seen.status).toBe(200);
      expect(seen.body.currentAssignment).toMatchObject({
        assigneeHidden: true,
        assigneeName: null,
        assigneeId: null,
        assigneeKind: 'EMPLOYEE',
      });
      expect(JSON.stringify(seen.body)).not.toContain(emp.cy);
    });
  });

  /* ------------------------------------------------------------ maintenance */

  describe('maintenance', () => {
    it('plans, edits, completes once, then is immutable; a void keeps the record', async () => {
      const asset = await newAsset(hana, 'MNT');
      const base = `/work-assets/${asset.id}/maintenance`;
      const planned = await call(hana, 'post', base, {
        type: 'PREVENTIVE',
        plannedFor: at('2026-03-10', '09:00'),
        notes: 'Grease',
      });
      expect(planned.status).toBe(201);
      expect(planned.body.status).toBe('PLANNED');
      expect(
        (await call(hana, 'post', base, { type: 'PREVENTIVE' })).status,
      ).toBe(400);
      const edited = await call(hana, 'patch', `${base}/${planned.body.id}`, {
        notes: 'Grease and filter',
      });
      expect(edited.status).toBe(200);
      expect(edited.body.notes).toBe('Grease and filter');
      const done = await call(
        hana,
        'post',
        `${base}/${planned.body.id}/complete`,
        {
          performedAt: at('2026-03-10', '10:00'),
          performedByEmployeeId: emp.ana,
        },
      );
      expect(done.status).toBe(201);
      expect(done.body).toMatchObject({
        status: 'COMPLETED',
        performedByName: expect.any(String),
      });
      // Immutable once completed.
      const edit = await call(hana, 'patch', `${base}/${planned.body.id}`, {
        notes: 'Rewrite history',
      });
      expect(edit.status).toBe(409);
      expect(code(edit.body)).toBe('WORK_ASSET_MAINTENANCE_IMMUTABLE');
      expect(
        (
          await call(hana, 'post', `${base}/${planned.body.id}/complete`, {
            performedAt: at('2026-03-11', '10:00'),
          })
        ).status,
      ).toBe(409);
      // Voiding needs a reason, works on a completed record, and cannot repeat.
      expect(
        (await call(hana, 'post', `${base}/${planned.body.id}/void`, {}))
          .status,
      ).toBe(400);
      const voided = await call(
        hana,
        'post',
        `${base}/${planned.body.id}/void`,
        { reason: 'Entered on the wrong asset' },
      );
      expect(voided.status).toBe(201);
      expect(voided.body.status).toBe('VOIDED');
      expect(
        (
          await call(hana, 'post', `${base}/${planned.body.id}/void`, {
            reason: 'Again',
          })
        ).status,
      ).toBe(409);
      // Never deleted: no DELETE route, and the row is still listed.
      expect(
        (await call(hana, 'delete', `${base}/${planned.body.id}`)).status,
      ).toBe(404);
      const list = await call(hana, 'get', base);
      expect(list.body.items).toHaveLength(1);
      expect(list.body.items[0].voidReason).toBe('Entered on the wrong asset');
      for (const action of [
        'WORK_ASSET_MAINTENANCE_RECORDED',
        'WORK_ASSET_MAINTENANCE_UPDATED',
        'WORK_ASSET_MAINTENANCE_COMPLETED',
        'WORK_ASSET_MAINTENANCE_VOIDED',
      ]) {
        expect(
          await prisma.auditLog.count({
            where: { tenantId, entityId: planned.body.id, action },
          }),
        ).toBe(1);
      }
    });

    it('records work already done in one step, and links an outage of the same asset only', async () => {
      const asset = await newAsset(hana, 'LNK');
      const other = await newAsset(hana, 'LNK2');
      const outageRes = await call(
        hana,
        'post',
        '/work-downtime',
        outage({
          assetId: asset.id,
          startsAt: at('2026-03-19', '08:00'),
          endsAt: at('2026-03-19', '09:00'),
        }),
      );
      expect(outageRes.status).toBe(201);
      const done = await call(
        hana,
        'post',
        `/work-assets/${asset.id}/maintenance`,
        {
          type: 'CORRECTIVE',
          performedAt: at('2026-03-19', '09:30'),
          downtimeEventId: outageRes.body.id,
        },
      );
      expect(done.status).toBe(201);
      expect(done.body).toMatchObject({
        status: 'COMPLETED',
        downtimeEventId: outageRes.body.id,
      });
      const wrong = await call(
        hana,
        'post',
        `/work-assets/${other.id}/maintenance`,
        {
          type: 'CORRECTIVE',
          performedAt: at('2026-03-19', '09:30'),
          downtimeEventId: outageRes.body.id,
        },
      );
      expect(wrong.status).toBe(400);
      expect(code(wrong.body)).toBe('WORK_ASSET_DOWNTIME_INVALID');
    });
  });

  /* ---------------------------------------------------------------- retire */

  describe('retiring', () => {
    it('closes the open assignment and takes nothing new, including downtime', async () => {
      const asset = await newAsset(hana, 'RET');
      await call(hana, 'post', `/work-assets/${asset.id}/assignments`, {
        assigneeKind: 'LOCATION',
        assigneeId: locationId,
      });
      expect(
        (await call(hana, 'post', `/work-assets/${asset.id}/retire`, {}))
          .status,
      ).toBe(400);
      const retired = await call(
        hana,
        'post',
        `/work-assets/${asset.id}/retire`,
        {
          reason: 'Scrapped after the fire',
        },
      );
      expect(retired.status).toBe(201);
      expect(retired.body).toMatchObject({
        status: 'RETIRED',
        currentAssignment: null,
        retireReason: 'Scrapped after the fire',
      });
      expect(
        await prisma.workAssetAssignment.count({
          where: { tenantId, assetId: asset.id, endsAt: null },
        }),
      ).toBe(0);
      const refused = await call(
        hana,
        'post',
        '/work-downtime',
        outage({
          assetId: asset.id,
          startsAt: at('2026-03-20', '08:00'),
          endsAt: at('2026-03-20', '09:00'),
        }),
      );
      expect(refused.status).toBe(409);
      expect(code(refused.body)).toBe('WORK_ASSET_RETIRED');
      for (const [path, body] of [
        [
          `/work-assets/${asset.id}/assignments`,
          { assigneeKind: 'LOCATION', assigneeId: locationId },
        ],
        [
          `/work-assets/${asset.id}/maintenance`,
          { type: 'INSPECTION', plannedFor: at('2026-03-21', '09:00') },
        ],
        [`/work-assets/${asset.id}/retire`, { reason: 'Again please' }],
      ] as const) {
        const res = await call(hana, 'post', path, body);
        expect({ path, status: res.status }).toEqual({ path, status: 409 });
      }
      expect(
        (
          await call(hana, 'patch', `/work-assets/${asset.id}`, {
            name: 'Zombie',
          })
        ).status,
      ).toBe(409);
      // It stays in the register, with its history.
      const listed = await call(
        hana,
        'get',
        '/work-assets?status=RETIRED&take=100',
      );
      expect(listed.body.items.some((a: any) => a.id === asset.id)).toBe(true);
    });
  });

  /* ------------------------------------------------------ downtime and capacity */

  describe('downtime linked to the register, and net capacity', () => {
    let press: Record<string, any>;
    const utilization = async () => {
      const res = await call(
        hana,
        'get',
        `/work-utilization?${PERIOD}&employeeId=${emp.ana}`,
      );
      expect(res.status).toBe(200);
      return res.body.people[0] as Record<string, number | string>;
    };
    const record = async (body: Record<string, unknown>) => {
      const made = await call(hana, 'post', '/work-downtime', outage(body));
      expect(made.status).toBe(201);
      return made.body as Record<string, any>;
    };

    beforeAll(async () => {
      press = await newAsset(hana, 'PRESS', { name: 'Press 7' });
    });

    it('before any outage: capacity 2,400 and nothing off it', async () => {
      expect(await utilization()).toMatchObject({
        capacityMinutes: 2400,
        downtimeMinutes: 0,
      });
    });

    it('snapshots the asset name and code, lets the register win over free text, and validates', async () => {
      const linked = await record({
        assetId: press.id,
        assetName: 'Ignored free text',
        startsAt: at('2026-03-03', '10:00'),
        endsAt: at('2026-03-03', '13:00'),
      });
      expect(linked).toMatchObject({
        assetId: press.id,
        assetName: 'Press 7',
        assetCode: press.key,
      });
      // A rename later does not rewrite what the event recorded.
      await call(hana, 'patch', `/work-assets/${press.id}`, {
        name: 'Press 7 (rebuilt)',
      });
      const after = await call(hana, 'get', `/work-downtime/${linked.id}`);
      expect(after.body.assetName).toBe('Press 7');
      // Neither an asset nor a name is a 400; a foreign asset is refused.
      const neither = await call(hana, 'post', '/work-downtime', {
        ...outage({
          startsAt: at('2026-03-03', '10:00'),
          endsAt: at('2026-03-03', '11:00'),
        }),
      });
      expect(neither.status).toBe(400);
      const foreign = await call(
        outsider,
        'post',
        '/work-downtime',
        outage({
          assetId: press.id,
          startsAt: at('2026-03-03', '10:00'),
          endsAt: at('2026-03-03', '11:00'),
          scheduleId: undefined,
          employeeIds: [emp.outsider],
        }),
      );
      expect(foreign.status).toBe(400);
      expect(code(foreign.body)).toBe('WORK_DOWNTIME_ASSET_INVALID');
      expect(
        (await call(hana, 'get', `/work-assets/${press.id}`)).body
          .downtimeEvents,
      ).toBe(1);
    });

    it('asset-linked and free-text outages reconcile by union: Tue 10:00-14:00 is 240 off, not 300 or 360', async () => {
      // Linked 10:00-13:00 (180), free text 12:00-14:00 (120), and a second linked
      // outage 11:00-12:00 wholly inside the first: the union is 10:00-14:00 = 240.
      await record({
        assetName: 'Legacy compressor',
        kind: 'SYSTEM_OUTAGE',
        startsAt: at('2026-03-03', '12:00'),
        endsAt: at('2026-03-03', '14:00'),
      });
      await record({
        assetId: press.id,
        startsAt: at('2026-03-03', '11:00'),
        endsAt: at('2026-03-03', '12:00'),
      });
      expect(await utilization()).toMatchObject({
        capacityMinutes: 2400 - 240,
        downtimeMinutes: 240,
      });
    });

    it('groups outage time by asset on request, with free text as its own group', async () => {
      const plain = await call(hana, 'get', `/work-downtime/summary?${PERIOD}`);
      expect(plain.status).toBe(200);
      expect(plain.body.byAsset).toBeUndefined();
      const grouped = await call(
        hana,
        'get',
        `/work-downtime/summary?${PERIOD}&byAsset=true`,
      );
      expect(grouped.status).toBe(200);
      // Overall is the union of everything: 240. Press 7: 10:00-13:00 U 11:00-12:00 = 180
      // over 3 events in its own group... 2 events. Free text: 12:00-14:00 = 120.
      expect(grouped.body.totalMinutes).toBe(240);
      const byKey = Object.fromEntries(
        grouped.body.byAsset.map((g: any) => [g.assetId ?? 'free', g]),
      );
      expect(byKey[press.id]).toMatchObject({ events: 2, minutes: 180 });
      expect(byKey.free).toMatchObject({ events: 1, minutes: 120 });
    });

    it('filters the event list by asset', async () => {
      const list = await call(
        hana,
        'get',
        `/work-downtime?assetId=${press.id}&take=100`,
      );
      expect(list.body.total).toBe(2);
      expect(list.body.items.every((e: any) => e.assetId === press.id)).toBe(
        true,
      );
    });

    it('leaks nothing it should not', async () => {
      for (const path of [
        '/work-assets?take=100',
        `/work-assets/${press.id}`,
        `/work-assets/${press.id}/assignments`,
        `/work-assets/${press.id}/maintenance`,
      ]) {
        const res = await call(hana, 'get', path);
        const text = JSON.stringify(res.body);
        for (const forbidden of [
          'passwordHash',
          'tenantId',
          otherTenantId,
          'refreshToken',
          'createdById',
          'retiredById',
        ]) {
          expect({ path, forbidden, hit: text.includes(forbidden) }).toEqual({
            path,
            forbidden,
            hit: false,
          });
        }
      }
    });
  });
});
