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
 * DP-MASTER WP-14.S2: the holder side of the asset register. Real database, real guards, real
 * HTTP. Hand-calculated expectations:
 *
 *   - a holder confirms an asset once: the second confirmation is 409, someone else's asset is
 *     404, and an account without the key is 403
 *   - one return request per assignment (409 after the first); it notifies the asset owner, the
 *     issuer and the holder's manager, never the requester
 *   - an asset issued 10 days ago and never confirmed surfaces for 7 days (and 10) but not for 30
 *   - `?mine=true` lists only what the caller holds, whatever their read level
 */
describeWithDatabase()(
  'Asset holder: acknowledge and return request (e2e)',
  () => {
    jest.setTimeout(600_000);

    let moduleRef: TestingModule;
    let app: INestApplication<App>;
    let prisma: PrismaService;
    let fixtures: DbFixtures;
    let actors: HttpActors;
    let tenantId: string;
    let otherTenantId: string;
    let keeper: HttpActor; // manages and assigns, no cost privilege
    let ben: HttpActor; // holder: read and write at SELF
    let benUserId: string;
    let outsider: HttpActor; // another tenant, full privileges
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
    const code = (body: Record<string, unknown>) =>
      (body.code ?? body.errorCode) as string | undefined;

    const ASSET_KEYS = [
      'work-assets.read',
      'work-assets.manage',
      'work-assets.assign',
    ];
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
    const R = SecurityPrivilege.READ;
    const M = SecurityPrivilege.MANAGE;
    const A = SecurityPrivilege.ASSIGN;
    const W = SecurityPrivilege.WRITE;
    const T = SecurityAccessLevel.TENANT;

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
      fixtures = new DbFixtures(prisma, 'wphd');
      actors = new HttpActors(app, suffix);
      const tenant = await fixtures.createTenant('wphd');
      tenantId = tenant.id;
      const org = await fixtures.createOrganization(tenantId);
      const unit = await fixtures.createBusinessUnit(tenantId, org);

      keeper = await mk('keeper', unit, T, ASSET_KEYS, [
        [ENTITY_KEYS.WORK_ASSETS, [R, M, A], T],
      ]);
      const HOLD = ['work-assets.read', 'work-assets.acknowledge'];
      const holderGrants: Array<
        [string, SecurityPrivilege[], SecurityAccessLevel]
      > = [[ENTITY_KEYS.WORK_ASSETS, [R, W], SecurityAccessLevel.SELF]];
      ben = await mk('ben', unit, SecurityAccessLevel.SELF, HOLD, holderGrants);
      await mk('cara', unit, SecurityAccessLevel.SELF, HOLD, holderGrants);
      benUserId = (
        await prisma.employee.findFirstOrThrow({
          where: { id: emp.ben },
          select: { userId: true },
        })
      ).userId!;

      const other = await fixtures.createTenant('wphdx');
      otherTenantId = other.id;
      const orgX = await fixtures.createOrganization(other.id);
      const unitX = await fixtures.createBusinessUnit(other.id, orgX);
      outsider = await mk(
        'outsider',
        unitX,
        T,
        [...new Set([...ASSET_KEYS, ...HOLD])],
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

    const newAsset = async (by: HttpActor, key: string, over: object = {}) => {
      const made = await call(by, 'post', '/work-assets', {
        key: `${key}-${suffix}`,
        name: `Laptop ${key}`,
        kind: 'LAPTOP',
        ...over,
      });
      expect(made.status).toBe(201);
      return made.body as Record<string, any>;
    };
    const issue = (by: HttpActor, assetId: string, to: string, over = {}) =>
      call(by, 'post', `/work-assets/${assetId}/assignments`, {
        assigneeKind: 'EMPLOYEE',
        assigneeId: to,
        ...over,
      });

    const openAssignment = (assetId: string, holder: string) =>
      prisma.workAssetAssignment.findFirstOrThrow({
        where: { tenantId, assetId, assigneeId: holder, endsAt: null },
      });

    describe('acknowledge', () => {
      it('confirms once, audits before and after, and refuses a repeat', async () => {
        const asset = await newAsset(keeper, 'ack1');
        expect((await issue(keeper, asset.id, emp.ben)).status).toBe(201);
        const first = await call(
          ben,
          'post',
          `/work-assets/${asset.id}/acknowledge`,
        );
        expect(first.status).toBe(201);
        const row = await openAssignment(asset.id, emp.ben);
        expect(row.acknowledgedAt).not.toBeNull();
        expect(row.acknowledgedById).toBe(benUserId);
        const audit = await prisma.auditLog.findFirstOrThrow({
          where: {
            tenantId,
            entityId: row.id,
            action: 'WORK_ASSET_ACKNOWLEDGED',
          },
        });
        expect(JSON.stringify(audit.beforeSnapshot)).toContain('null');
        expect(JSON.stringify(audit.afterSnapshot)).toContain('acknowledgedAt');
        const again = await call(
          ben,
          'post',
          `/work-assets/${asset.id}/acknowledge`,
        );
        expect(again.status).toBe(409);
        expect(code(again.body)).toBe('WORK_ASSET_ALREADY_ACKNOWLEDGED');
      });

      it('is 404 for an asset held by someone else, unissued, or in another tenant', async () => {
        const asset = await newAsset(keeper, 'ack2');
        await issue(keeper, asset.id, emp.cara);
        expect(
          (await call(ben, 'post', `/work-assets/${asset.id}/acknowledge`))
            .status,
        ).toBe(404);
        expect(
          (await call(outsider, 'post', `/work-assets/${asset.id}/acknowledge`))
            .status,
        ).toBe(404);
        expect(
          (await call(ben, 'post', `/work-assets/${randomUUID()}/acknowledge`))
            .status,
        ).toBe(404);
        expect(
          (await openAssignment(asset.id, emp.cara)).acknowledgedAt,
        ).toBeNull();
      });

      it('is 403 for an account without the acknowledge key', async () => {
        const asset = await newAsset(keeper, 'ack3');
        await issue(keeper, asset.id, emp.ben);
        expect(
          (await call(keeper, 'post', `/work-assets/${asset.id}/acknowledge`))
            .status,
        ).toBe(403);
      });

      it('rejects a body field and a non-uuid id', async () => {
        const asset = await newAsset(keeper, 'ack4');
        await issue(keeper, asset.id, emp.ben);
        expect(
          (
            await call(ben, 'post', `/work-assets/${asset.id}/return-request`, {
              note: 'x',
              assigneeId: emp.cara,
            })
          ).status,
        ).toBe(400);
        expect(
          (await call(ben, 'post', '/work-assets/not-a-uuid/acknowledge'))
            .status,
        ).toBe(400);
      });
    });

    describe('return request', () => {
      it('records the request once, notifies the issuer and not the requester', async () => {
        const asset = await newAsset(keeper, 'rr1');
        await issue(keeper, asset.id, emp.ben);
        const made = await call(
          ben,
          'post',
          `/work-assets/${asset.id}/return-request`,
          {
            note: '  leaving the project  ',
          },
        );
        expect(made.status).toBe(201);
        // the keeper issued it and ben has no manager or owner on file: one recipient
        expect(made.body.notified).toBe(1);
        const row = await openAssignment(asset.id, emp.ben);
        expect(row.returnRequestedAt).not.toBeNull();
        expect(row.returnRequestNote).toBe('leaving the project');
        const again = await call(
          ben,
          'post',
          `/work-assets/${asset.id}/return-request`,
        );
        expect(again.status).toBe(409);
        expect(code(again.body)).toBe('WORK_ASSET_RETURN_ALREADY_REQUESTED');
      });

      it('never notifies the requester even when they own the asset', async () => {
        const asset = await newAsset(keeper, 'rr0');
        await issue(keeper, asset.id, emp.ben);
        await prisma.workAsset.update({
          where: { id: asset.id },
          data: { ownerEmployeeId: emp.ben },
        });
        const made = await call(
          ben,
          'post',
          `/work-assets/${asset.id}/return-request`,
        );
        expect(made.status).toBe(201);
        // owner and requester are the same person: only the issuer is told
        expect(made.body.notified).toBe(1);
      });

      it('is 404 for a non-holder and 400 for an over-long note', async () => {
        const asset = await newAsset(keeper, 'rr2');
        await issue(keeper, asset.id, emp.ben);
        expect(
          (
            await call(
              outsider,
              'post',
              `/work-assets/${asset.id}/return-request`,
            )
          ).status,
        ).toBe(404);
        expect(
          (
            await call(ben, 'post', `/work-assets/${asset.id}/return-request`, {
              note: 'x'.repeat(501),
            })
          ).status,
        ).toBe(400);
      });

      it('closing the assignment through the keeper return ends the request', async () => {
        const asset = await newAsset(keeper, 'rr3');
        await issue(keeper, asset.id, emp.ben);
        await call(ben, 'post', `/work-assets/${asset.id}/return-request`);
        const back = await call(
          keeper,
          'post',
          `/work-assets/${asset.id}/return`,
          {
            condition: 'GOOD',
          },
        );
        expect(back.status).toBe(201);
        expect(
          (await call(ben, 'post', `/work-assets/${asset.id}/return-request`))
            .status,
        ).toBe(404);
      });
    });

    describe('unacknowledged and mine', () => {
      it('lists by age: 10 days old shows at 7 and 10, not at 30; confirmed ones drop out', async () => {
        const old = await newAsset(keeper, 'un1');
        const fresh = await newAsset(keeper, 'un2');
        const confirmed = await newAsset(keeper, 'un3');
        for (const a of [old, fresh, confirmed])
          await issue(keeper, a.id, emp.ben);
        const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000 - 60_000);
        await prisma.workAssetAssignment.updateMany({
          where: {
            tenantId,
            assetId: { in: [old.id, confirmed.id] },
            endsAt: null,
          },
          data: { startsAt: tenDaysAgo },
        });
        await call(ben, 'post', `/work-assets/${confirmed.id}/acknowledge`);
        const keys = (b: any) => b.items.map((i: any) => i.assetKey);
        const at7 = await call(keeper, 'get', '/work-assets/unacknowledged');
        expect(at7.status).toBe(200);
        expect(at7.body.olderThanDays).toBe(7);
        expect(keys(at7.body)).toContain(old.key);
        expect(keys(at7.body)).not.toContain(fresh.key);
        expect(keys(at7.body)).not.toContain(confirmed.key);
        const row = at7.body.items.find((i: any) => i.assetKey === old.key);
        expect(row.daysSinceIssue).toBe(10);
        expect(row.holderName).toBeTruthy();
        expect(JSON.stringify(row)).not.toContain(emp.ben);
        const at10 = await call(
          keeper,
          'get',
          '/work-assets/unacknowledged?olderThanDays=10',
        );
        expect(keys(at10.body)).toContain(old.key);
        const at30 = await call(
          keeper,
          'get',
          '/work-assets/unacknowledged?olderThanDays=30',
        );
        expect(keys(at30.body)).not.toContain(old.key);
        expect(
          (
            await call(
              keeper,
              'get',
              '/work-assets/unacknowledged?olderThanDays=-1',
            )
          ).status,
        ).toBe(400);
      });

      it('is manage-only and tenant-scoped', async () => {
        expect(
          (await call(ben, 'get', '/work-assets/unacknowledged')).status,
        ).toBe(403);
        const theirs = await call(
          outsider,
          'get',
          '/work-assets/unacknowledged?olderThanDays=0',
        );
        expect(theirs.status).toBe(200);
        expect(JSON.stringify(theirs.body)).not.toContain(`-${suffix}`);
      });

      it('mine=true narrows a wide reader to what they hold', async () => {
        const asset = await newAsset(keeper, 'mine1');
        await issue(keeper, asset.id, emp.cara);
        const wide = await call(keeper, 'get', '/work-assets?take=100');
        expect(JSON.stringify(wide.body)).toContain(asset.key);
        const mine = await call(
          keeper,
          'get',
          '/work-assets?mine=true&take=100',
        );
        expect(mine.status).toBe(200);
        expect(JSON.stringify(mine.body)).not.toContain(asset.key);
        const own = await newAsset(keeper, 'mine2');
        await issue(keeper, own.id, emp.keeper);
        const again = await call(
          keeper,
          'get',
          '/work-assets?mine=true&take=100',
        );
        expect(again.body.items.map((i: any) => i.key)).toEqual([own.key]);
      });
    });
  },
);
