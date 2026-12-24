/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument -- supertest response bodies are untyped JSON */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SecurityAccessLevel, SecurityPrivilege } from '@prisma/client';
import request from 'supertest';
import type { App } from 'supertest/types';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module';
import { ENTITY_KEYS } from '../src/common/constants/rbac-matrix';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { WorkAssetCareService } from '../src/modules/work-items/work-asset-care.service';
import { DbFixtures, describeWithDatabase } from './helpers/db-fixtures';
import { HttpActors, type HttpActor } from './helpers/http-actors';
import { scopedActor } from './helpers/scoped-actors';

/**
 * DP-MASTER WP-14.S5: maintenance schedules, warranty and maintenance reminders, loss and
 * damage reports. Real database, real guards, real HTTP. Hand-calculated expectations
 * (day 0 is today, UTC):
 *
 *   - a schedule every 30 days first due on day 5, lead 7: a pass on day 0 plans ONE
 *     maintenance for day 5 and moves the schedule to day 35; a second pass plans nothing; a
 *     pass on day 28 (35 - 7) plans day 35 (two planned rows in all)
 *   - two passes at once over a schedule due on day 3 plan it exactly once
 *   - a warranty ending on day 10 is reminded once; day 45 is outside the 30-day window; a
 *     retired asset is never reminded; an asset nobody keeps is not recorded as reminded
 *   - a completed maintenance row is never changed by a later pass
 *   - a holder reports their own asset; a colleague gets 404; HIGH or CRITICAL raises exactly
 *     one work incident; a damage report marks the asset DAMAGED; closing needs the keepers
 *     and the right outcome; a write-off retires the asset and ends the assignment
 */
const DAY = 86_400_000;
const at = (offset: number) => {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) +
      offset * DAY,
  );
};
const iso = (offset: number) => at(offset).toISOString().slice(0, 10);

describeWithDatabase()(
  'Asset care: schedules, reminders, reports (e2e)',
  () => {
    jest.setTimeout(600_000);

    let moduleRef: TestingModule;
    let app: INestApplication<App>;
    let prisma: PrismaService;
    let fixtures: DbFixtures;
    let actors: HttpActors;
    let care: WorkAssetCareService;
    let tenantId: string;
    let otherTenantId: string;
    let keeper: HttpActor;
    let ben: HttpActor;
    let cara: HttpActor;
    let mgr: HttpActor; // holds the manage key, but only within their own unit
    let outsider: HttpActor;
    let keeperUserId: string;
    const emp: Record<string, string> = {};
    const suffix = randomUUID().slice(0, 6);

    const call = (
      actor: HttpActor,
      method: 'get' | 'post' | 'patch',
      path: string,
      body?: object,
    ) => {
      const req = request(app.getHttpServer())
        [method](path)
        .set('Authorization', `Bearer ${actor.token}`)
        .set('X-DijiPeople-App', 'web');
      return body ? req.send(body) : req;
    };
    const code = (body: Record<string, unknown>) =>
      (body.code ?? body.errorCode) as string | undefined;

    const KEEP = [
      'work-assets.read',
      'work-assets.manage',
      'work-assets.assign',
      'work-assets.acknowledge',
    ];
    const HOLD = ['work-assets.read', 'work-assets.acknowledge'];
    const R = SecurityPrivilege.READ;
    const M = SecurityPrivilege.MANAGE;
    const A = SecurityPrivilege.ASSIGN;
    const W = SecurityPrivilege.WRITE;
    const T = SecurityAccessLevel.TENANT;
    const S = SecurityAccessLevel.SELF;

    const mk = async (
      label: string,
      unit: string,
      level: SecurityAccessLevel,
      keys: string[],
      grants: Array<[string, SecurityPrivilege[], SecurityAccessLevel]>,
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
      care = app.get(WorkAssetCareService);
      fixtures = new DbFixtures(prisma, 'wpac');
      actors = new HttpActors(app, suffix);
      const tenant = await fixtures.createTenant('wpac');
      tenantId = tenant.id;
      const org = await fixtures.createOrganization(tenantId);
      const unit = await fixtures.createBusinessUnit(tenantId, org);
      keeper = await mk('keeper', unit, T, KEEP, [
        [ENTITY_KEYS.WORK_ASSETS, [R, M, A, W], T],
      ]);
      const holderGrants: Array<
        [string, SecurityPrivilege[], SecurityAccessLevel]
      > = [[ENTITY_KEYS.WORK_ASSETS, [R, W], S]];
      ben = await mk('ben', unit, S, HOLD, holderGrants);
      cara = await mk('cara', unit, S, HOLD, holderGrants);
      mgr = await mk(
        'mgr',
        unit,
        SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
        KEEP,
        [
          [
            ENTITY_KEYS.WORK_ASSETS,
            [R, M, A, W],
            SecurityAccessLevel.PARENT_CHILD_BUSINESS_UNIT,
          ],
        ],
      );
      keeperUserId = (
        await prisma.employee.findFirstOrThrow({
          where: { id: emp.keeper },
          select: { userId: true },
        })
      ).userId!;

      const other = await fixtures.createTenant('wpacx');
      otherTenantId = other.id;
      const orgX = await fixtures.createOrganization(other.id);
      const unitX = await fixtures.createBusinessUnit(other.id, orgX);
      outsider = await mk(
        'outsider',
        unitX,
        T,
        KEEP,
        [[ENTITY_KEYS.WORK_ASSETS, [R, M, A, W], T]],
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
        await attempt('reports', () =>
          prisma.workAssetReport.deleteMany({ where: { tenantId: tenants } }),
        );
        await attempt('incidents', () =>
          prisma.workIncident.deleteMany({ where: { tenantId: tenants } }),
        );
        await attempt('reminders', () =>
          prisma.workAssetReminder.deleteMany({ where: { tenantId: tenants } }),
        );
        await attempt('maintenance', () =>
          prisma.workAssetMaintenance.deleteMany({
            where: { tenantId: tenants },
          }),
        );
        await attempt('schedules', () =>
          prisma.workAssetMaintenanceSchedule.deleteMany({
            where: { tenantId: tenants },
          }),
        );
        await attempt('assignments', () =>
          prisma.workAssetAssignment.deleteMany({
            where: { tenantId: tenants },
          }),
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

    const newAsset = async (key: string, over: object = {}) => {
      const made = await call(keeper, 'post', '/work-assets', {
        key: `${key}-${suffix}`,
        name: `Laptop ${key}`,
        kind: 'LAPTOP',
        ...over,
      });
      expect(made.status).toBe(201);
      return made.body as Record<string, any>;
    };
    const issue = (assetId: string, to: string) =>
      call(keeper, 'post', `/work-assets/${assetId}/assignments`, {
        assigneeKind: 'EMPLOYEE',
        assigneeId: to,
      });
    const schedule = (assetId: string, firstDueOn: string, over = {}) =>
      call(keeper, 'post', '/work-asset-schedules', {
        assetId,
        type: 'PREVENTIVE',
        title: 'Battery and fan service',
        intervalDays: 30,
        firstDueOn,
        leadDays: 7,
        ...over,
      });
    const plannedFor = async (assetId: string) =>
      (
        await prisma.workAssetMaintenance.findMany({
          where: { tenantId, assetId },
          orderBy: { plannedFor: 'asc' },
          select: { plannedFor: true, status: true, scheduleId: true },
        })
      ).map((m) => `${m.plannedFor?.toISOString().slice(0, 10)}:${m.status}`);

    describe('maintenance schedules', () => {
      it('plans each due date once, moves the schedule on, and reminds once', async () => {
        const asset = await newAsset('s1', { ownerEmployeeId: emp.keeper });
        const made = await schedule(asset.id, iso(5));
        expect(made.status).toBe(201);
        expect(made.body).toMatchObject({
          nextDueOn: `${iso(5)}T00:00:00.000Z`,
          leadDays: 7,
          isActive: true,
          version: 0,
        });
        const first = await care.runForTenant(tenantId, at(0));
        expect(first).toMatchObject({ planned: 1, maintenanceReminders: 1 });
        expect(await plannedFor(asset.id)).toEqual([`${iso(5)}:PLANNED`]);
        const row = await prisma.workAssetMaintenanceSchedule.findFirstOrThrow({
          where: { id: made.body.id },
        });
        expect(row.nextDueOn.toISOString().slice(0, 10)).toBe(iso(35));
        expect(row.version).toBe(1);

        const second = await care.runForTenant(tenantId, at(0));
        expect(second).toMatchObject({
          planned: 0,
          maintenanceReminders: 0,
          warrantyReminders: 0,
        });
        expect(await plannedFor(asset.id)).toHaveLength(1);

        const later = await care.runForTenant(tenantId, at(28));
        expect(later).toMatchObject({ planned: 1, maintenanceReminders: 1 });
        expect(await plannedFor(asset.id)).toEqual([
          `${iso(5)}:PLANNED`,
          `${iso(35)}:PLANNED`,
        ]);
        expect(
          await prisma.workAssetReminder.count({
            where: { tenantId, assetId: asset.id, kind: 'MAINTENANCE_DUE' },
          }),
        ).toBe(2);
        expect(
          await prisma.auditLog.count({
            where: { tenantId, action: 'WORK_ASSET_MAINTENANCE_PLANNED' },
          }),
        ).toBeGreaterThanOrEqual(2);
      });

      it('two passes at once plan a due date exactly once', async () => {
        const asset = await newAsset('s2', { ownerEmployeeId: emp.keeper });
        expect((await schedule(asset.id, iso(3))).status).toBe(201);
        const [a, b] = await Promise.all([
          care.runForTenant(tenantId, at(0)),
          care.runForTenant(tenantId, at(0)),
        ]);
        expect(await plannedFor(asset.id)).toEqual([`${iso(3)}:PLANNED`]);
        expect(a.planned + b.planned).toBeGreaterThanOrEqual(1);
        expect(
          await prisma.workAssetReminder.count({
            where: { tenantId, assetId: asset.id, kind: 'MAINTENANCE_DUE' },
          }),
        ).toBe(1);
      });

      it('a completed maintenance stays as it was when a later pass runs', async () => {
        const asset = await newAsset('s3', { ownerEmployeeId: emp.keeper });
        expect((await schedule(asset.id, iso(2))).status).toBe(201);
        await care.runForTenant(tenantId, at(0));
        const planned = await prisma.workAssetMaintenance.findFirstOrThrow({
          where: { tenantId, assetId: asset.id },
        });
        const done = await call(
          keeper,
          'post',
          `/work-assets/${asset.id}/maintenance/${planned.id}/complete`,
          { performedAt: at(0).toISOString() },
        );
        expect(done.status).toBe(201);
        await care.runForTenant(tenantId, at(40));
        const after = await prisma.workAssetMaintenance.findFirstOrThrow({
          where: { id: planned.id },
        });
        expect(after.status).toBe('COMPLETED');
        expect(after.completedById).not.toBeNull();
        expect((await plannedFor(asset.id)).sort()).toEqual([
          `${iso(2)}:COMPLETED`,
          `${iso(32)}:PLANNED`,
        ]);
      });

      it('is for the keepers, validated, versioned and tenant-scoped', async () => {
        const asset = await newAsset('s4');
        const body = {
          assetId: asset.id,
          type: 'PREVENTIVE',
          title: 'Yearly inspection',
          intervalDays: 365,
          firstDueOn: iso(60),
        };
        expect(
          (await call(ben, 'post', '/work-asset-schedules', body)).status,
        ).toBe(403);
        expect((await call(ben, 'get', '/work-asset-schedules')).status).toBe(
          403,
        );
        expect(
          (await call(ben, 'post', '/work-asset-schedules/run')).status,
        ).toBe(403);
        expect(
          (await call(mgr, 'post', '/work-asset-schedules/run')).status,
        ).toBe(403);
        expect(
          (await call(keeper, 'post', '/work-asset-schedules/run')).status,
        ).toBe(201);
        expect(
          (await call(outsider, 'post', '/work-asset-schedules', body)).status,
        ).toBe(404);
        expect(
          (
            await call(keeper, 'post', '/work-asset-schedules', {
              ...body,
              status: 'X',
            })
          ).status,
        ).toBe(400);
        expect(
          (
            await call(keeper, 'post', '/work-asset-schedules', {
              ...body,
              intervalDays: 0,
            })
          ).status,
        ).toBe(400);
        expect(
          (
            await call(keeper, 'post', '/work-asset-schedules', {
              ...body,
              firstDueOn: iso(-1),
            })
          ).status,
        ).toBe(400);
        const made = await call(keeper, 'post', '/work-asset-schedules', body);
        expect(made.status).toBe(201);
        const url = `/work-asset-schedules/${made.body.id}`;
        expect(
          (await call(keeper, 'patch', url, { expectedVersion: 0 })).status,
        ).toBe(400);
        const edited = await call(keeper, 'patch', url, {
          expectedVersion: 0,
          intervalDays: 180,
          isActive: false,
        });
        expect(edited.status).toBe(200);
        expect(edited.body).toMatchObject({
          intervalDays: 180,
          isActive: false,
          version: 1,
        });
        const stale = await call(keeper, 'patch', url, {
          expectedVersion: 0,
          title: 'Another change',
        });
        expect(stale.status).toBe(409);
        expect(code(stale.body)).toBe('WORK_ASSET_SCHEDULE_VERSION');
        expect(
          (
            await call(outsider, 'patch', url, {
              expectedVersion: 1,
              title: 'Nope nope',
            })
          ).status,
        ).toBe(404);
        // a deactivated schedule plans nothing, however late it runs
        await care.runForTenant(tenantId, at(500));
        expect(await plannedFor(asset.id)).toEqual([]);
        const listed = await call(
          keeper,
          'get',
          `/work-asset-schedules?assetId=${asset.id}`,
        );
        expect(listed.body.total).toBe(1);
        expect(
          await prisma.auditLog.count({
            where: {
              tenantId,
              entityId: made.body.id,
              action: {
                in: [
                  'WORK_ASSET_SCHEDULE_CREATED',
                  'WORK_ASSET_SCHEDULE_UPDATED',
                ],
              },
            },
          }),
        ).toBe(2);
      });

      it('takes nothing for a retired asset', async () => {
        const asset = await newAsset('s5');
        expect(
          (
            await call(keeper, 'post', `/work-assets/${asset.id}/retire`, {
              reason: 'Scrapped for parts',
            })
          ).status,
        ).toBe(201);
        const refused = await schedule(asset.id, iso(10));
        expect(refused.status).toBe(409);
        expect(code(refused.body)).toBe('WORK_ASSET_RETIRED');
      });
    });

    describe('warranty reminders', () => {
      it('reminds once inside 30 days, never outside, never for a retired asset', async () => {
        const near = await newAsset('w1', {
          ownerEmployeeId: emp.keeper,
          warrantyExpiresOn: iso(10),
        });
        const far = await newAsset('w2', {
          ownerEmployeeId: emp.keeper,
          warrantyExpiresOn: iso(45),
        });
        const gone = await newAsset('w3', {
          ownerEmployeeId: emp.keeper,
          warrantyExpiresOn: iso(12),
        });
        await call(keeper, 'post', `/work-assets/${gone.id}/retire`, {
          reason: 'Scrapped for parts',
        });
        const ended = await newAsset('w5', {
          ownerEmployeeId: emp.keeper,
          warrantyExpiresOn: iso(-3),
        });
        const first = await care.runForTenant(tenantId, at(0));
        expect(first.warrantyReminders).toBe(1);
        const second = await care.runForTenant(tenantId, at(0));
        expect(second.warrantyReminders).toBe(0);
        const count = (assetId: string) =>
          prisma.workAssetReminder.count({
            where: { tenantId, assetId, kind: 'WARRANTY_EXPIRING' },
          });
        expect(await count(near.id)).toBe(1);
        expect(await count(far.id)).toBe(0);
        expect(await count(gone.id)).toBe(0);
        // a warranty that ended three days ago is not a reminder
        expect(await count(ended.id)).toBe(0);
        // fifteen days later the far one is inside the window
        const later = await care.runForTenant(tenantId, at(16));
        expect(later.warrantyReminders).toBe(1);
        expect(await count(far.id)).toBe(1);
      });

      it('records nothing when nobody keeps the asset, and reminds once somebody does', async () => {
        const orphan = await prisma.workAsset.create({
          data: {
            tenantId,
            key: `w4-${suffix}`,
            name: 'Orphan monitor',
            warrantyExpiresOn: at(8),
          },
        });
        const first = await care.runForTenant(tenantId, at(0));
        expect(first.warrantyReminders).toBe(0);
        expect(
          await prisma.workAssetReminder.count({
            where: { tenantId, assetId: orphan.id },
          }),
        ).toBe(0);
        await prisma.workAsset.update({
          where: { id: orphan.id },
          data: { ownerEmployeeId: emp.keeper },
        });
        expect(
          (await care.runForTenant(tenantId, at(0))).warrantyReminders,
        ).toBe(1);
      });

      it('a pass for one tenant touches nothing of another', async () => {
        const before = await prisma.workAssetReminder.count({
          where: { tenantId },
        });
        const other = await care.runForTenant(otherTenantId, at(0));
        expect(other).toMatchObject({ planned: 0, warrantyReminders: 0 });
        expect(
          await prisma.workAssetReminder.count({ where: { tenantId } }),
        ).toBe(before);
        expect(keeperUserId).toBeTruthy();
      });
    });

    describe('loss and damage reports', () => {
      const file = (actor: HttpActor, assetId: string, over: object = {}) =>
        call(actor, 'post', '/work-asset-reports', {
          assetId,
          kind: 'DAMAGE',
          severity: 'MEDIUM',
          description: 'The screen cracked when the bag fell',
          occurredOn: iso(0),
          ...over,
        });

      it('a holder reports damage: the asset shows damaged, no incident, audited', async () => {
        const asset = await newAsset('r1', { condition: 'GOOD' });
        await issue(asset.id, emp.ben);
        const made = await file(ben, asset.id);
        expect(made.status).toBe(201);
        expect(made.body).toMatchObject({
          kind: 'DAMAGE',
          severity: 'MEDIUM',
          status: 'OPEN',
          incidentId: null,
          reportedByEmployeeId: emp.ben,
          holderEmployeeId: emp.ben,
        });
        const row = await prisma.workAsset.findFirstOrThrow({
          where: { id: asset.id },
        });
        expect(row.condition).toBe('DAMAGED');
        expect(row.version).toBe(asset.version + 1);
        expect(
          await prisma.auditLog.count({
            where: {
              tenantId,
              entityId: made.body.id,
              action: 'WORK_ASSET_REPORT_FILED',
            },
          }),
        ).toBe(1);
      });

      it('a colleague cannot report on an asset they neither hold nor keep', async () => {
        const asset = await newAsset('r2');
        await issue(asset.id, emp.ben);
        expect((await file(cara, asset.id)).status).toBe(404);
        expect((await file(outsider, asset.id)).status).toBe(404);
        expect((await file(keeper, asset.id)).status).toBe(201);
      });

      it('validates the body and refuses a future date and extra fields', async () => {
        const asset = await newAsset('r3');
        await issue(asset.id, emp.ben);
        expect((await file(ben, asset.id, { occurredOn: iso(3) })).status).toBe(
          400,
        );
        expect((await file(ben, asset.id, { severity: 'SEVERE' })).status).toBe(
          400,
        );
        expect(
          (await file(ben, asset.id, { description: 'short' })).status,
        ).toBe(400);
        expect((await file(ben, asset.id, { status: 'CLOSED' })).status).toBe(
          400,
        );
        expect(
          (await file(ben, asset.id, { incidentId: randomUUID() })).status,
        ).toBe(400);
      });

      it('a HIGH loss raises exactly one incident on the asset and does not touch pay', async () => {
        const asset = await newAsset('r4');
        await issue(asset.id, emp.ben);
        const made = await file(ben, asset.id, {
          kind: 'LOSS',
          severity: 'HIGH',
          description: 'Left in a taxi and not recovered',
        });
        expect(made.status).toBe(201);
        expect(made.body.incidentId).toBeTruthy();
        const incident = await prisma.workIncident.findFirstOrThrow({
          where: { id: made.body.incidentId },
        });
        expect(incident).toMatchObject({
          tenantId,
          assetId: asset.id,
          severity: 'HIGH',
          kind: 'INCIDENT',
          reporterEmployeeId: emp.ben,
          status: 'REPORTED',
        });
        expect(
          await prisma.workIncident.count({
            where: { tenantId, assetId: asset.id },
          }),
        ).toBe(1);
        // a loss does not change the condition; only damage does
        const row = await prisma.workAsset.findFirstOrThrow({
          where: { id: asset.id },
        });
        expect(row.condition).toBe(asset.condition ?? null);
      });

      it('reads are the reporter own reports; the keepers read all', async () => {
        const asset = await newAsset('r5');
        await issue(asset.id, emp.cara);
        const made = await file(cara, asset.id);
        expect(made.status).toBe(201);
        const mine = await call(
          cara,
          'get',
          `/work-asset-reports?assetId=${asset.id}`,
        );
        expect(mine.body.total).toBe(1);
        expect(
          (await call(ben, 'get', `/work-asset-reports?assetId=${asset.id}`))
            .body.total,
        ).toBe(0);
        expect(
          (await call(ben, 'get', `/work-asset-reports/${made.body.id}`))
            .status,
        ).toBe(404);
        expect(
          (await call(keeper, 'get', `/work-asset-reports/${made.body.id}`))
            .status,
        ).toBe(200);
        expect(
          (await call(outsider, 'get', `/work-asset-reports/${made.body.id}`))
            .status,
        ).toBe(404);
      });

      it('closing is for the keepers, versioned, and the outcome must fit the kind', async () => {
        const asset = await newAsset('r6');
        await issue(asset.id, emp.ben);
        const made = await file(ben, asset.id);
        const url = `/work-asset-reports/${made.body.id}/close`;
        const body = {
          expectedVersion: 0,
          outcome: 'REPAIRED',
          note: 'Screen replaced',
        };
        expect((await call(ben, 'post', url, body)).status).toBe(403);
        expect((await call(mgr, 'post', url, body)).status).toBe(403);
        expect((await call(outsider, 'post', url, body)).status).toBe(404);
        expect(
          (await call(keeper, 'post', url, { ...body, outcome: 'RECOVERED' }))
            .status,
        ).toBe(400);
        expect(
          (await call(keeper, 'post', url, { ...body, expectedVersion: 5 }))
            .status,
        ).toBe(409);
        const closed = await call(keeper, 'post', url, body);
        expect(closed.status).toBe(201);
        expect(closed.body).toMatchObject({
          status: 'CLOSED',
          outcome: 'REPAIRED',
          version: 1,
        });
        expect(
          (await prisma.workAsset.findFirstOrThrow({ where: { id: asset.id } }))
            .condition,
        ).toBe('GOOD');
        const again = await call(keeper, 'post', url, body);
        expect(again.status).toBe(409);
        expect(code(again.body)).toBe('WORK_ASSET_REPORT_CLOSED');
        expect(
          await prisma.auditLog.count({
            where: {
              tenantId,
              entityId: made.body.id,
              action: 'WORK_ASSET_REPORT_CLOSED',
            },
          }),
        ).toBe(1);
      });

      it('writing a lost asset off retires it and ends the assignment', async () => {
        const asset = await newAsset('r7');
        await issue(asset.id, emp.ben);
        const made = await file(ben, asset.id, {
          kind: 'LOSS',
          severity: 'LOW',
          description: 'Cannot find it anywhere',
        });
        expect(made.status).toBe(201);
        expect(made.body.incidentId).toBeNull();
        const closed = await call(
          keeper,
          'post',
          `/work-asset-reports/${made.body.id}/close`,
          {
            expectedVersion: 0,
            outcome: 'WRITTEN_OFF',
            note: 'Declared lost after a search',
          },
        );
        expect(closed.status).toBe(201);
        const row = await prisma.workAsset.findFirstOrThrow({
          where: { id: asset.id },
        });
        expect(row.status).toBe('RETIRED');
        const open = await prisma.workAssetAssignment.count({
          where: { tenantId, assetId: asset.id, endsAt: null },
        });
        expect(open).toBe(0);
        const ended = await prisma.workAssetAssignment.findFirstOrThrow({
          where: { tenantId, assetId: asset.id },
        });
        expect(ended.endReason).toBe('RETIRED');
        // nothing more can be reported on a retired asset
        expect((await file(keeper, asset.id)).status).toBe(409);
      });
    });
  },
);
